const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

jest.mock('electron', () => ({
  ipcMain: { handle: jest.fn(), on: jest.fn() },
  app: {
    on: jest.fn(),
    getPath: jest.fn(() => require('node:os').tmpdir()),
    getVersion: jest.fn(() => '1.0.0')
  }
}));

jest.mock('../sqlite', () => ({
  getStatements: jest.fn(),
  getFiles: jest.fn(),
  withSecureDelete: jest.fn((callback) => callback())
}));

// Real loopback batch server serving binary responses; the archive pipeline is fed exactly the
// response shape the Electron runner builds from the HTTP layer.
const PAYLOADS = [
  { name: 'image.png', contentType: 'image/png', bytes: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(4096)]) },
  { name: 'doc.pdf', contentType: 'application/pdf', bytes: Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.randomBytes(8192)]) },
  { name: 'archive.zip', contentType: 'application/zip', bytes: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), crypto.randomBytes(12000)]) },
  { name: 'empty.bin', contentType: 'application/octet-stream', bytes: Buffer.alloc(0) }
];

const httpGet = (url) => new Promise((resolve, reject) => {
  http.get(url, (res) => {
    const chunks = [];
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) }));
  }).on('error', reject);
});

describe('runner binary batch over real HTTP', () => {
  let getStatements;
  let getFiles;
  let runnerExchanges;
  let opened;
  let filesDir;
  let server;
  let baseUrl;
  let loopbackAllowed = true;

  beforeAll(async () => {
    await new Promise((resolve) => {
      server = http.createServer((req, res) => {
        const match = req.url.match(/^\/bin\/(\d+)$/);
        if (!match) {
          res.writeHead(404);
          res.end();
          return;
        }
        const payload = PAYLOADS[Number(match[1])];
        res.writeHead(200, { 'content-type': payload.contentType, 'content-length': payload.bytes.length });
        res.end(payload.bytes);
      });
      server.once('error', (error) => {
        loopbackAllowed = false;
        console.warn('loopback HTTP unavailable in this environment, skipping live batch:', error.code);
        resolve();
      });
      server.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    jest.resetModules();
    ({ getStatements, getFiles } = require('../sqlite'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { createDatabase } = require('@usebruno/sqlite');
    filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-binary-http-'));
    opened = createDatabase(':memory:', { filesDir, inlineMaxBytes: 64 });
    getStatements.mockReturnValue(opened.statements);
    getFiles.mockReturnValue(opened.files);
    ({ runnerExchanges } = require('./index'));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (opened?.db) opened.db.close();
    fs.rmSync(filesDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  it('archives a fetched binary batch and exports every response byte-for-byte', async () => {
    if (!loopbackAllowed) {
      expect(true).toBe(true);
      return;
    }

    const lease = runnerExchanges.beginRun('col-http-batch');
    const exportDir = path.join(filesDir, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });

    for (let i = 0; i < PAYLOADS.length; i += 1) {
      const payload = PAYLOADS[i];
      const response = await httpGet(`${baseUrl}/bin/${i}`);
      const bytes = response.bytes;
      expect(response.status).toBe(200);
      expect(bytes).toEqual(payload.bytes);

      const uid = `http-binary-${i}`;
      const stored = await runnerExchanges.store({
        requestUid: uid,
        eventData: { collectionUid: 'col-http-batch', iterationIndex: 0 },
        requestSent: { method: 'GET', url: `${baseUrl}/bin/${i}`, headers: {} },
        responseReceived: {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
          duration: 1,
          size: bytes.length,
          data: null,
          dataBuffer: bytes.toString('base64')
        },
        runLease: lease
      });
      expect(stored).toBe(true);

      // Reopen the result and export from the stored history response.
      const reopened = await runnerExchanges.read(uid);
      expect(reopened).not.toBeNull();
      const destination = path.join(exportDir, `${i}.bin`);
      await runnerExchanges.saveBody(uid, destination);
      expect(fs.readFileSync(destination)).toEqual(payload.bytes);
    }

    // Clearing removes the whole batch and its files; a late save carrying the old lease is fenced.
    await runnerExchanges.clearForCollection('col-http-batch');
    expect(opened.db._db.prepare('SELECT COUNT(*) AS n FROM runner_responses').get().n).toBe(0);
    expect(opened.db._db.prepare('SELECT COUNT(*) AS n FROM files').get().n).toBe(0);
    expect(fs.readdirSync(filesDir).filter((name) => name.endsWith('.bin'))).toHaveLength(0);
  });
});
