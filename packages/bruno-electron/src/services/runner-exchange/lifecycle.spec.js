const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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

const waitForPredicate = async (predicate, { tries = 100, intervalMs = 5 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error('timed out waiting for condition');
};

// Deterministic binary payloads that look like the responses a batch runner would archive.
const makeBinary = (seed, size, signature = Buffer.from([])) => {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const body = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) body[i] = Math.floor(random() * 256);
  signature.copy(body, 0);
  return body;
};

const pngBytes = (seed, size) => makeBinary(seed, size, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const pdfBytes = (seed, size) => makeBinary(seed, size, Buffer.from('%PDF-1.7\n'));
const zipBytes = (seed, size) => makeBinary(seed, size, Buffer.from([0x50, 0x4b, 0x03, 0x04]));

const responseWithBuffer = (bytes, contentType) => ({
  status: 200,
  statusText: 'OK',
  headers: { 'content-type': contentType },
  duration: 42,
  size: bytes.length,
  data: null,
  dataBuffer: bytes.toString('base64')
});

describe('runner archive ownership and run-result lifecycle', () => {
  let getStatements;
  let getFiles;
  let runnerExchanges;
  let opened;
  let filesDir;
  let errorSpy;

  beforeEach(() => {
    jest.resetModules();
    ({ getStatements, getFiles } = require('../sqlite'));
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const { createDatabase } = require('@usebruno/sqlite');
    filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-runner-lifecycle-'));
    // Small inline threshold forces binary bodies to spill to <uuid>.bin files.
    opened = createDatabase(':memory:', { filesDir, inlineMaxBytes: 128 });
    getStatements.mockReturnValue(opened.statements);
    getFiles.mockReturnValue(opened.files);

    ({ runnerExchanges } = require('./index'));
  });

  afterEach(() => {
    errorSpy.mockRestore();
    if (opened?.db) opened.db.close();
    fs.rmSync(filesDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  const rawDb = () => opened.db._db;
  const fileRowCount = () => rawDb().prepare('SELECT COUNT(*) AS n FROM files').get().n;
  const runnerRowCount = () => rawDb().prepare('SELECT COUNT(*) AS n FROM runner_responses').get().n;
  const spilledFiles = () => fs.readdirSync(filesDir).filter((name) => name.endsWith('.bin'));

  // Every index row must point at existing files and every files row must be owned by a runner
  // row (this suite only writes runner archives): no dangling index and no ownerless file.
  const assertArchiveConsistent = () => {
    const rows = rawDb()
      .prepare('SELECT request_file_id AS requestFileId, response_file_id AS responseFileId, body_file_id AS bodyFileId FROM runner_responses')
      .all();
    const referenced = new Set();
    for (const row of rows) {
      for (const id of [row.requestFileId, row.responseFileId, row.bodyFileId]) {
        if (id === null || id === undefined) continue;
        expect(rawDb().prepare('SELECT id FROM files WHERE id = ?').get(id)).toBeTruthy();
        referenced.add(id);
      }
    }
    for (const file of rawDb().prepare('SELECT id FROM files').all()) {
      expect(referenced.has(file.id)).toBe(true);
    }
    const named = new Set(rawDb().prepare('SELECT file_name AS fileName FROM files WHERE file_name IS NOT NULL').all().map((row) => row.fileName));
    for (const name of spilledFiles()) {
      expect(named.has(name)).toBe(true);
    }
  };

  it('rolls the already-written body back when the preview metadata write fails halfway', async () => {
    const bytes = pngBytes(11, 4096);
    const realWrite = opened.files.write.bind(opened.files);
    let writeCall = 0;
    jest.spyOn(opened.files, 'write').mockImplementation(async (data, options) => {
      writeCall += 1;
      // The body entry is call 1; the response preview metadata entry is call 2 and fails.
      if (writeCall === 2) throw new Error('simulated archive write interruption');
      return realWrite(data, options);
    });

    const committed = await runnerExchanges.store({
      requestUid: 'interrupted-1',
      eventData: { collectionUid: 'col-failure' },
      responseReceived: responseWithBuffer(bytes, 'image/png')
    });

    expect(committed).toBe(false);
    expect(runnerRowCount()).toBe(0);
    expect(fileRowCount()).toBe(0);
    expect(spilledFiles()).toHaveLength(0);
    expect(await runnerExchanges.read('interrupted-1')).toBeNull();
  });

  it('discards the staged body and preview files when the index commit fails', async () => {
    const bytes = zipBytes(22, 8192);
    const realExecute = opened.statements.execute.bind(opened.statements);
    jest.spyOn(opened.statements, 'execute').mockImplementation((name, params) => {
      if (name === 'upsert_runner_response') throw new Error('simulated index failure');
      return realExecute(name, params);
    });

    const committed = await runnerExchanges.store({
      requestUid: 'commit-failed-1',
      eventData: { collectionUid: 'col-commit' },
      responseReceived: responseWithBuffer(bytes, 'application/zip')
    });

    expect(committed).toBe(false);
    expect(runnerRowCount()).toBe(0);
    expect(fileRowCount()).toBe(0);
    expect(spilledFiles()).toHaveLength(0);
  });

  it('fences a save that is still writing when clear runs and never resurrects the record', async () => {
    const lease = runnerExchanges.beginRun('col-race');
    const bytes = pdfBytes(33, 16 * 1024);

    let releaseBodyWrite;
    const bodyWriteGate = new Promise((resolve) => {
      releaseBodyWrite = resolve;
    });
    const realWrite = opened.files.write.bind(opened.files);
    let bodyWriteStarted = false;
    jest.spyOn(opened.files, 'write').mockImplementation(async (data, options) => {
      const result = await realWrite(data, options);
      if (!bodyWriteStarted) {
        bodyWriteStarted = true;
        await bodyWriteGate;
      }
      return result;
    });

    const savePromise = runnerExchanges.store({
      requestUid: 'late-race',
      eventData: { collectionUid: 'col-race' },
      responseReceived: responseWithBuffer(bytes, 'application/pdf'),
      runLease: lease
    });

    await waitForPredicate(() => bodyWriteStarted);
    // The user clears results from the run results page while this binary is still saving.
    await runnerExchanges.clearForCollection('col-race');
    releaseBodyWrite();

    const committed = await savePromise;
    expect(committed).toBe(false);
    expect(await runnerExchanges.read('late-race')).toBeNull();
    expect(runnerRowCount()).toBe(0);
    expect(fileRowCount()).toBe(0);
    expect(spilledFiles()).toHaveLength(0);
  });

  it('blocks a late response save from an already-cleared run even after its request phase committed', async () => {
    const lease = runnerExchanges.beginRun('col-late');

    expect(await runnerExchanges.store({
      requestUid: 'old-run',
      eventData: { collectionUid: 'col-late', iterationIndex: 0 },
      requestSent: { method: 'GET', url: 'https://example.com/binary.png', headers: {} },
      runLease: lease
    })).toBe(true);
    expect(runnerRowCount()).toBe(1);
    expect(fileRowCount()).toBe(1);

    await runnerExchanges.clearForCollection('col-late');
    expect(await runnerExchanges.read('old-run')).toBeNull();
    expect(fileRowCount()).toBe(0);
    expect(spilledFiles()).toHaveLength(0);

    // The same old batch's response arrives late (large binary) after the clear.
    const committed = await runnerExchanges.store({
      requestUid: 'old-run',
      eventData: { collectionUid: 'col-late', iterationIndex: 0 },
      responseReceived: responseWithBuffer(pngBytes(44, 24 * 1024), 'image/png'),
      runLease: lease
    });

    expect(committed).toBe(false);
    expect(await runnerExchanges.read('old-run')).toBeNull();
    expect(runnerRowCount()).toBe(0);
    expect(fileRowCount()).toBe(0);
    expect(spilledFiles()).toHaveLength(0);
  });

  it('supersedes the previous run on replacement and lets the new run archive and export binary bytes', async () => {
    const oldLease = runnerExchanges.beginRun('col-replace');
    const newLease = runnerExchanges.beginRun('col-replace');

    const oldCommitted = await runnerExchanges.store({
      requestUid: 'replaced-run',
      eventData: { collectionUid: 'col-replace' },
      responseReceived: responseWithBuffer(makeBinary(55, 4096, Buffer.from('OLD')), 'application/octet-stream'),
      runLease: oldLease
    });
    expect(oldCommitted).toBe(false);
    expect(runnerRowCount()).toBe(0);
    expect(fileRowCount()).toBe(0);

    const payloads = [
      { uid: 'new-png', bytes: pngBytes(61, 5000), contentType: 'image/png' },
      { uid: 'new-pdf', bytes: pdfBytes(62, 9000), contentType: 'application/pdf' },
      { uid: 'new-inline', bytes: Buffer.from('{"ok":true,"n":1}'), contentType: 'application/json' }
    ];

    for (const payload of payloads) {
      const requestStored = await runnerExchanges.store({
        requestUid: payload.uid,
        eventData: { collectionUid: 'col-replace' },
        requestSent: { method: 'GET', url: `https://example.com/${payload.uid}`, headers: {} },
        runLease: newLease
      });
      expect(requestStored).toBe(true);
      const responseStored = await runnerExchanges.store({
        requestUid: payload.uid,
        eventData: { collectionUid: 'col-replace' },
        responseReceived: responseWithBuffer(payload.bytes, payload.contentType),
        runLease: newLease
      });
      expect(responseStored).toBe(true);
    }

    await assertArchiveConsistent();

    // Reopening the run results page reads the stored exchanges back; explicit export copies the
    // exact archived bytes, including binary payloads that spilled to disk.
    for (const payload of payloads) {
      const exchange = await runnerExchanges.read(payload.uid);
      expect(exchange).not.toBeNull();
      const destination = path.join(filesDir, `export-${payload.uid}.bin`);
      await runnerExchanges.saveBody(payload.uid, destination);
      expect(fs.readFileSync(destination)).toEqual(payload.bytes);
      expect(crypto.createHash('sha256').update(fs.readFileSync(destination)).digest('hex'))
        .toBe(crypto.createHash('sha256').update(payload.bytes).digest('hex'));
    }
  });

  it('fails loudly on export/read when a referenced body index is dangling instead of writing an empty file', async () => {
    const { requestResponseFiles } = require('../request-response-files');
    await runnerExchanges.store({
      requestUid: 'dangling',
      eventData: { collectionUid: 'col-dangling' },
      responseReceived: responseWithBuffer(zipBytes(77, 6000), 'application/zip')
    });

    const row = opened.statements.execute('get_runner_response', { request_uid: 'dangling' });
    expect(row.bodyFileId).toBeTruthy();
    const bodyLocation = opened.files.locate(row.bodyFileId);
    expect(bodyLocation.path).toBeTruthy();

    // Case 1: the spilled bytes were removed out-of-band (crash/cleanup) while the index still
    // names the body file: export must surface the missing bytes, not write an empty file.
    fs.rmSync(bodyLocation.path, { force: true });

    const destination = path.join(filesDir, 'dangling-export.bin');
    await expect(runnerExchanges.saveBody('dangling', destination)).rejects.toThrow('missing from the file store');
    expect(fs.existsSync(destination)).toBe(false);
    await expect(runnerExchanges.read('dangling')).rejects.toThrow('missing from the file store');

    // Case 2: the files row itself is gone but the runner index still carries a body id
    // (a dangling index the FK cannot prevent on a degraded/older database).
    await expect(
      requestResponseFiles.saveBody({ responseFileId: row.responseFileId, bodyFileId: 99999999 }, path.join(filesDir, 'guard.bin'))
    ).rejects.toThrow('missing from the file store');
  });

  describe('binary batch scenario: interrupt, clear during save, reopen and export', () => {
    const payloads = [
      { name: 'image.png', contentType: 'image/png', bytes: pngBytes(101, 12000) },
      { name: 'doc.pdf', contentType: 'application/pdf', bytes: pdfBytes(102, 20000) },
      { name: 'archive.zip', contentType: 'application/zip', bytes: zipBytes(103, 30000) },
      { name: 'photo.webp', contentType: 'image/webp', bytes: makeBinary(104, 18000, Buffer.from([0x52, 0x49, 0x46, 0x46])) },
      { name: 'small.json', contentType: 'application/json', bytes: Buffer.from(JSON.stringify({ binaryBatch: true, items: [1, 2, 3] })) },
      { name: 'empty.bin', contentType: 'application/octet-stream', bytes: Buffer.alloc(0) }
    ];

    it('keeps the archive consistent through interruption and clear and exports a fresh batch byte-for-byte', async () => {
      // 1. The batch responses (the same bytes the runner pipeline receives from the HTTP layer;
      //    a real loopback-server variant lives in binary-batch-http.spec.js).
      const fetched = payloads.map((payload) => ({ ...payload, bytes: Buffer.from(payload.bytes) }));

      // 2. First run: archive the batch under one run lease. One request's save is interrupted
      //    halfway (preview write fails) and must leave no ownerless body.
      const firstLease = runnerExchanges.beginRun('col-batch');
      const realWrite = opened.files.write.bind(opened.files);
      let interrupted = false;
      jest.spyOn(opened.files, 'write').mockImplementation(async (data, options) => {
        if (!interrupted && options?.contentType === 'application/pdf') {
          // Fail the response preview metadata write of the PDF after its body was staged.
          interrupted = true;
          throw new Error('injected save interruption');
        }
        return realWrite(data, options);
      });

      const archivedUids = [];
      for (let i = 0; i < fetched.length; i += 1) {
        const payload = fetched[i];
        const uid = `batch-first-${i}`;
        const committed = await runnerExchanges.store({
          requestUid: uid,
          eventData: { collectionUid: 'col-batch', iterationIndex: 0 },
          responseReceived: responseWithBuffer(payload.bytes, payload.contentType),
          runLease: firstLease
        });
        if (payload.name === 'doc.pdf') {
          expect(committed).toBe(false);
        } else if (payload.bytes.length === 0) {
          // An empty body carries no body file; the preview metadata still commits.
          expect(committed).toBe(true);
          archivedUids.push(uid);
        } else {
          expect(committed).toBe(true);
          archivedUids.push(uid);
        }
      }
      jest.restoreAllMocks();
      expect(interrupted).toBe(true);
      await assertArchiveConsistent();
      console.log(`[scenario] first batch archived ${archivedUids.length} responses; interrupted PDF rolled back; files=${fileRowCount()} rows, bins=${spilledFiles().length}`);

      // 3. A late save from the same batch is still writing (gated) when Clear is triggered.
      let releaseLate;
      const lateGate = new Promise((resolve) => { releaseLate = resolve; });
      let lateWriteStarted = false;
      const lateRealWrite = opened.files.write.bind(opened.files);
      jest.spyOn(opened.files, 'write').mockImplementation(async (data, options) => {
        const result = await lateRealWrite(data, options);
        if (!lateWriteStarted) {
          lateWriteStarted = true;
          await lateGate;
        }
        return result;
      });
      const lateSave = runnerExchanges.store({
        requestUid: 'batch-late-after-clear',
        eventData: { collectionUid: 'col-batch', iterationIndex: 0 },
        responseReceived: responseWithBuffer(pngBytes(202, 7000), 'image/png'),
        runLease: firstLease
      });
      await waitForPredicate(() => lateWriteStarted);
      await runnerExchanges.clearForCollection('col-batch');
      releaseLate();
      expect(await lateSave).toBe(false);
      jest.restoreAllMocks();

      // 4. Reopen the run results page: every old record is gone and the storage is fully empty.
      for (const uid of [...archivedUids, 'batch-first-1', 'batch-late-after-clear']) {
        expect(await runnerExchanges.read(uid)).toBeNull();
      }
      expect(runnerRowCount()).toBe(0);
      expect(fileRowCount()).toBe(0);
      expect(spilledFiles()).toHaveLength(0);
      console.log('[scenario] after clear+late-save: runner rows=0, file rows=0, orphan bins=0 (no resurrection / dangling index)');

      // 5. A replacement run archives the binary batch again; reopening reads and explicit export
      //    must reproduce every byte exactly (no empty-file masquerade).
      const secondLease = runnerExchanges.beginRun('col-batch');
      const exportDir = path.join(filesDir, 'exports');
      fs.mkdirSync(exportDir, { recursive: true });
      for (let i = 0; i < fetched.length; i += 1) {
        const payload = fetched[i];
        const uid = `batch-second-${i}`;
        const committed = await runnerExchanges.store({
          requestUid: uid,
          eventData: { collectionUid: 'col-batch', iterationIndex: 1 },
          requestSent: { method: 'GET', url: `https://batch.example.com/bin/${i}-${payload.name}`, headers: {} },
          responseReceived: responseWithBuffer(payload.bytes, payload.contentType),
          runLease: secondLease
        });
        expect(committed).toBe(true);

        const reopened = await runnerExchanges.read(uid);
        expect(reopened).not.toBeNull();
        const destination = path.join(exportDir, `${i}-${payload.name}`);
        await runnerExchanges.saveBody(uid, destination);
        const exported = fs.readFileSync(destination);
        expect(exported).toEqual(payload.bytes);
        const hash = crypto.createHash('sha256').update(exported).digest('hex').slice(0, 16);
        console.log(`[scenario] export ${payload.name.padEnd(12)} ${String(payload.bytes.length).padStart(7)}B sha256:${hash} exact=${exported.equals(payload.bytes)}`);
      }
      await assertArchiveConsistent();

      // The empty response exports a genuine zero-byte file; every binary export is non-empty
      // where the source was non-empty.
      expect(fs.statSync(path.join(exportDir, '5-empty.bin')).size).toBe(0);
      for (let i = 0; i < 5; i += 1) {
        expect(fs.statSync(path.join(exportDir, `${i}-${payloads[i].name}`)).size).toBe(payloads[i].bytes.length);
      }
    });
  });
});
