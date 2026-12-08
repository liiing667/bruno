const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it, expect, beforeEach, afterEach } = require('@jest/globals');

let mockUserData;

jest.mock('electron', () => {
  const handlers = {};
  return {
    ipcMain: {
      handle: jest.fn((channel, handler) => {
        handlers[channel] = handler;
      }),
      on: jest.fn(),
      _getHandler: (channel) => handlers[channel]
    },
    app: { getPath: jest.fn(() => mockUserData), getVersion: jest.fn(() => '1.0.0') }
  };
});

jest.mock('@usebruno/filestore', () => {
  const filestore = jest.requireActual('@usebruno/filestore');
  return { ...filestore, stringifyRequestViaWorker: async (item, options) => filestore.stringifyRequest(item, options) };
});

const { ipcMain } = require('electron');
const { openApiToBruno } = require('@usebruno/converters');
const { stringifyRequest, parseRequest } = require('@usebruno/filestore');
const fsPromises = require('node:fs/promises');
const registerOpenAPISyncIpc = require('../../src/ipc/openapi-sync');
const { _test } = registerOpenAPISyncIpc;

const SOURCE_URL = 'https://example.com/missing.json';
const OK = { 200: { description: 'OK' } };

const multiEndpointSpec = {
  openapi: '3.0.3',
  info: { title: 'Restore API', version: '1' },
  servers: [{ url: 'https://api.example.com' }],
  components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
  paths: {
    '/one': { get: { summary: 'One', security: [{ bearerAuth: [] }], responses: OK } },
    '/two': { post: { summary: 'Two', security: [{ bearerAuth: [] }], responses: OK } },
    '/three': { put: { summary: 'Three', security: [{ bearerAuth: [] }], responses: OK } }
  }
};

const specItemFile = (spec, name) => {
  const item = openApiToBruno(spec).items.find((each) => each.name === name);
  return `${sanitize(name)}.bru`;
};

const sanitize = (name) => name.replace(/[^a-zA-Z0-9-_]+/g, '-');

describe('release journal for safe batch retries', () => {
  let collectionPath;

  const writeStoredSpec = (spec) => {
    const specsDir = path.join(mockUserData, 'specs');
    fs.mkdirSync(specsDir, { recursive: true });
    fs.writeFileSync(path.join(specsDir, 'stored.json'), JSON.stringify(spec));
    fs.writeFileSync(path.join(specsDir, 'metadata.json'), JSON.stringify({ [collectionPath]: [{ filename: 'stored.json', sourceUrl: SOURCE_URL }] }));
  };

  const missingEndpoints = () => [
    { id: 'GET:/one', method: 'get', path: '/one' },
    { id: 'POST:/two', method: 'post', path: '/two' },
    { id: 'PUT:/three', method: 'put', path: '/three' }
  ];

  const restore = (endpoints) => ipcMain._getHandler('renderer:add-missing-endpoints')({}, { collectionPath, endpoints });

  // New request files go through fs/promises, resets through fs-extra's
  // writeFileSync. Fail both after `allowedWrites` request-file writes while
  // leaving journal/metadata writes untouched.
  const failRequestWritesAfter = (allowedWrites) => {
    const originalSyncWrite = fs.writeFileSync;
    const originalPromiseWrite = fsPromises.writeFile;
    let requestWrites = 0;
    const isRequestFile = (target) => typeof target === 'string' && target.startsWith(collectionPath) && target.endsWith('.bru');
    const deny = (target) => {
      const error = new Error(`EACCES: permission denied, open '${target}'`);
      error.code = 'EACCES';
      throw error;
    };
    const syncSpy = jest.spyOn(fs, 'writeFileSync').mockImplementation(function (...args) {
      if (isRequestFile(args[0])) {
        requestWrites += 1;
        if (requestWrites > allowedWrites) deny(args[0]);
      }
      return originalSyncWrite.apply(this, args);
    });
    const promiseSpy = jest.spyOn(fsPromises, 'writeFile').mockImplementation(async (...args) => {
      if (isRequestFile(args[0])) {
        requestWrites += 1;
        if (requestWrites > allowedWrites) deny(args[0]);
      }
      return originalPromiseWrite.apply(this, args);
    });
    return {
      restoreSpies: () => {
        syncSpy.mockRestore();
        promiseSpy.mockRestore();
      }
    };
  };

  beforeEach(() => {
    mockUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-release-user-data-'));
    collectionPath = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-release-collection-'));
    fs.writeFileSync(
      path.join(collectionPath, 'bruno.json'),
      JSON.stringify({ version: '1', name: 'Restore API', type: 'collection', openapi: [{ sourceUrl: SOURCE_URL, groupBy: 'tags' }] })
    );
    registerOpenAPISyncIpc({ webContents: { send: jest.fn() } });
    writeStoredSpec(multiEndpointSpec);
  });

  afterEach(() => {
    // Restore permissions in case a test locked a directory.
    try {
      fs.chmodSync(collectionPath, 0o755);
    } catch { /* ignore */ }
    fs.rmSync(collectionPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    fs.rmSync(mockUserData, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  it('reports a partial failure instead of success and records which files failed', async () => {
    // Let the first request file land, then fail every later request write.
    const { restoreSpies } = failRequestWritesAfter(1);

    await expect(restore(missingEndpoints())).rejects.toMatchObject({ code: 'BATCH_PARTIAL_FAILURE' });
    restoreSpies();

    const release = _test.getCollectionRelease(collectionPath);
    expect(release).toBeTruthy();
    const restoreOp = release.operations.restore;
    expect(restoreOp.entries).toHaveLength(3);
    expect(restoreOp.entries.filter((entry) => entry.state === 'done')).toHaveLength(1);
    expect(restoreOp.entries.filter((entry) => entry.state === 'failed').length).toBeGreaterThan(0);
    expect(restoreOp.entries.find((entry) => entry.state === 'failed').lastError).toContain('EACCES');
  });

  it('retries only the unfinished endpoints and completes the batch without duplicates', async () => {
    // First attempt: let the first endpoint land, then fail the next ones.
    const { restoreSpies } = failRequestWritesAfter(1);

    await expect(restore(missingEndpoints())).rejects.toMatchObject({ code: 'BATCH_PARTIAL_FAILURE' });
    restoreSpies();

    const filesAfterFirstAttempt = fs.readdirSync(collectionPath).filter((file) => file.endsWith('.bru'));
    expect(filesAfterFirstAttempt).toHaveLength(1);

    // Retry with permissions restored: the done entry is skipped, the rest finish.
    const result = await restore(missingEndpoints());
    expect(result.success).toBe(true);
    expect(result.addedCount).toBe(3);

    const requestFiles = fs.readdirSync(collectionPath).filter((file) => file.endsWith('.bru'));
    expect(requestFiles.sort()).toEqual(['One.bru', 'Three.bru', 'Two.bru']);
    // No suffixed duplicates from the retry (e.g. Two 1.bru).
    expect(requestFiles.some((file) => /\d+\.bru$/.test(file))).toBe(false);

    // A fully completed batch clears its journal operation.
    const release = _test.getCollectionRelease(collectionPath);
    expect(release.operations.restore).toBeUndefined();
  });

  it('keeps spec, endpoints and sync status bound to one release across a reopen', async () => {
    const result = await restore(missingEndpoints());
    expect(result.releaseId).toBeTruthy();

    // Simulate reopening the collection: re-register IPC, read the release handler.
    registerOpenAPISyncIpc({ webContents: { send: jest.fn() } });
    const releaseState = await ipcMain._getHandler('renderer:get-openapi-sync-release')({}, { collectionPath });

    expect(releaseState.release.releaseId).toBe(result.releaseId);
    expect(releaseState.release.specHash).toBeTruthy();
    expect(releaseState.release.specFilename).toBe('stored.json');
    expect(releaseState.pendingOperations).toEqual([]);

    // The on-disk endpoints really came from the same spec revision.
    const oneFile = path.join(collectionPath, specItemFile(multiEndpointSpec, 'One'));
    const parsed = parseRequest(fs.readFileSync(oneFile, 'utf8'), { format: 'bru' });
    expect(parsed.request.method).toBe('GET');
    expect(parsed.request.auth.mode).toBe('bearer');
  });

  it('opens a new release when the spec revision changes', () => {
    const first = _test.openReleaseForSpec({ collectionPath, spec: multiEndpointSpec, specFilename: 'stored.json', sourceUrl: SOURCE_URL });
    const changedSpec = {
      ...multiEndpointSpec,
      info: { title: 'Restore API', version: '2' }
    };
    const second = _test.openReleaseForSpec({ collectionPath, spec: changedSpec, specFilename: 'stored.json', sourceUrl: SOURCE_URL });

    expect(second.releaseId).not.toBe(first.releaseId);
    expect(second.specHash).not.toBe(first.specHash);

    // Reopening the same revision reuses the release.
    const reopened = _test.openReleaseForSpec({ collectionPath, spec: changedSpec, specFilename: 'stored.json', sourceUrl: SOURCE_URL });
    expect(reopened.releaseId).toBe(second.releaseId);
  });

  it('marks reset entries done or failed and resumes them on retry', async () => {
    // Create the request files first, then drift them away from the spec.
    const items = openApiToBruno(multiEndpointSpec).items;
    const endpointFiles = {};
    for (const item of items) {
      const filePath = path.join(collectionPath, `${sanitize(item.name)}.bru`);
      const drifted = {
        ...item,
        request: { ...item.request, headers: [{ uid: 'x', name: 'X-Debug', value: '1', enabled: true }] }
      };
      fs.writeFileSync(filePath, stringifyRequest(drifted, { format: 'bru' }));
      endpointFiles[item.request.method] = filePath;
    }

    const endpoints = [
      { id: 'GET:/one', method: 'get', path: '/one', pathname: endpointFiles.GET },
      { id: 'POST:/two', method: 'post', path: '/two', pathname: endpointFiles.POST },
      { id: 'PUT:/three', method: 'put', path: '/three', pathname: endpointFiles.PUT }
    ];

    const originalWrite = fs.writeFileSync;
    const spy = jest.spyOn(fs, 'writeFileSync');
    let writes = 0;
    spy.mockImplementation(function (...args) {
      const target = typeof args[0] === 'string' ? args[0] : '';
      if (target.startsWith(collectionPath) && target.endsWith('.bru')) {
        writes += 1;
        if (writes > 1) {
          const error = new Error(`EACCES: permission denied, open '${target}'`);
          error.code = 'EACCES';
          throw error;
        }
      }
      return originalWrite.apply(this, args);
    });

    await expect(ipcMain._getHandler('renderer:reset-endpoints-to-spec')({}, { collectionPath, endpoints }))
      .rejects.toMatchObject({ code: 'BATCH_PARTIAL_FAILURE' });
    spy.mockRestore();

    const release = _test.getCollectionRelease(collectionPath);
    expect(release.operations.reset.entries.filter((entry) => entry.state === 'done')).toHaveLength(1);
    expect(release.operations.reset.entries.filter((entry) => entry.state === 'failed')).toHaveLength(2);

    const retry = await ipcMain._getHandler('renderer:reset-endpoints-to-spec')({}, { collectionPath, endpoints });
    expect(retry.success).toBe(true);
    expect(retry.resetCount).toBe(3);

    for (const filePath of Object.values(endpointFiles)) {
      const parsed = parseRequest(fs.readFileSync(filePath, 'utf8'), { format: 'bru' });
      expect(parsed.request.headers.map((header) => header.name)).not.toContain('X-Debug');
    }
    expect(_test.getCollectionRelease(collectionPath).operations.reset).toBeUndefined();
  });
});
