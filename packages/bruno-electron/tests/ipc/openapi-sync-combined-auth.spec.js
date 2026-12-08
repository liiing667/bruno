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
const { stringifyRequest } = require('@usebruno/filestore');
const registerOpenAPISyncIpc = require('../../src/ipc/openapi-sync');
const { _test } = registerOpenAPISyncIpc;

const SOURCE_URL = 'https://example.com/secured.json';
const OK = { 200: { description: 'OK' } };

// One endpoint with an AND security requirement (bearer + api key together),
// one ordinary single-scheme endpoint and one public endpoint.
const combinedAuthSpec = {
  openapi: '3.0.3',
  info: { title: 'Combined Auth API', version: '1' },
  servers: [{ url: 'https://api.example.com' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer' },
      apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' }
    }
  },
  paths: {
    '/double-locked': {
      get: {
        summary: 'Double locked',
        security: [{ bearerAuth: [], apiKeyAuth: [] }],
        responses: OK
      }
    },
    '/single': {
      get: {
        summary: 'Single scheme',
        security: [{ bearerAuth: [] }],
        responses: OK
      }
    },
    '/public': {
      get: {
        summary: 'Public',
        security: [],
        responses: OK
      }
    }
  }
};

// A spec whose global security combines two schemes; operations inherit it.
const globalCombinedAuthSpec = {
  ...combinedAuthSpec,
  security: [{ bearerAuth: [], apiKeyAuth: [] }],
  paths: {
    '/inherited': { get: { summary: 'Inherited', responses: OK } },
    '/overridden-public': { get: { summary: 'Public override', security: [], responses: OK } }
  }
};

const simpleSpec = {
  openapi: '3.0.3',
  info: { title: 'Simple API', version: '1' },
  servers: [{ url: 'https://api.example.com' }],
  components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
  paths: {
    '/single': { get: { summary: 'Single scheme', security: [{ bearerAuth: [] }], responses: OK } }
  }
};

describe('findCombinedAuthEndpoints', () => {
  it('flags operations whose security requirement combines two schemes', () => {
    const blocked = _test.findCombinedAuthEndpoints(combinedAuthSpec);
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({
      id: 'GET:/double-locked',
      method: 'GET',
      path: '/double-locked',
      schemeNames: ['bearerAuth', 'apiKeyAuth']
    });
    expect(blocked[0].reason).toContain('bearerAuth + apiKeyAuth');
  });

  it('flags operations inheriting a combined global requirement but not explicit overrides', () => {
    const blocked = _test.findCombinedAuthEndpoints(globalCombinedAuthSpec);
    expect(blocked.map((entry) => entry.id)).toEqual(['GET:/inherited']);
  });

  it('returns nothing for single-scheme and public operations', () => {
    expect(_test.findCombinedAuthEndpoints(simpleSpec)).toEqual([]);
  });

  it('does not treat an empty requirement as a combination', () => {
    expect(_test.combinedSecurityRequirement({})).toBeNull();
    expect(_test.combinedSecurityRequirement({ bearerAuth: [] })).toBeNull();
    expect(_test.combinedSecurityRequirement({ bearerAuth: [], apiKeyAuth: [] })).toEqual(['bearerAuth', 'apiKeyAuth']);
  });
});

describe.each(['bru', 'yml'])('combined auth in a %s collection', (format) => {
  let collectionPath;

  const fileOf = (name) => path.join(collectionPath, `${name}.${format}`);

  const writeStoredSpec = (spec) => {
    const specsDir = path.join(mockUserData, 'specs');
    fs.mkdirSync(specsDir, { recursive: true });
    fs.writeFileSync(path.join(specsDir, 'stored.json'), JSON.stringify(spec));
    fs.writeFileSync(path.join(specsDir, 'metadata.json'), JSON.stringify({ [collectionPath]: [{ filename: 'stored.json', sourceUrl: SOURCE_URL }] }));
  };

  const writeRequest = (name, spec = combinedAuthSpec) => {
    const item = openApiToBruno(spec).items.find((each) => each.name === name);
    fs.writeFileSync(fileOf(name), stringifyRequest(item, { format }));
  };

  beforeEach(() => {
    mockUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-combined-auth-user-data-'));
    collectionPath = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-combined-auth-collection-'));
    fs.writeFileSync(
      path.join(collectionPath, 'bruno.json'),
      JSON.stringify({ version: '1', name: 'Combined Auth API', type: 'collection', openapi: [{ sourceUrl: SOURCE_URL, groupBy: 'tags' }] })
    );
    registerOpenAPISyncIpc({ webContents: { send: jest.fn() } });
  });

  afterEach(() => {
    fs.rmSync(collectionPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    fs.rmSync(mockUserData, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  it('reports the combined-auth endpoint as blocked in remote drift and keeps it out of missing/modified', async () => {
    writeStoredSpec(simpleSpec);
    const drift = await ipcMain._getHandler('renderer:get-collection-drift')({}, {
      collectionPath,
      compareSpec: combinedAuthSpec
    });

    expect(drift.blockedAuthEndpoints.map((entry) => entry.id)).toEqual(['GET:/double-locked']);
    const listedIds = [...drift.missing, ...drift.modified, ...drift.inSync].map((entry) => entry.id);
    expect(listedIds).not.toContain('GET:/double-locked');
    // Single-scheme and public endpoints are still classified normally.
    expect(drift.missing.map((entry) => entry.id).sort()).toEqual(['GET:/public', 'GET:/single']);
  });

  it('does not add blocked entries to the regular change lists in a spec comparison', async () => {
    writeStoredSpec(simpleSpec);
    // Local file source: compare-openapi-specs reads the spec from disk.
    const specFile = path.join(collectionPath, 'published.json');
    fs.writeFileSync(specFile, JSON.stringify(combinedAuthSpec));

    const result = await ipcMain._getHandler('renderer:compare-openapi-specs')({}, {
      collectionPath,
      sourceUrl: 'published.json'
    });

    expect(result.isValid).toBe(true);
    expect(result.blockedAuthEndpoints.map((entry) => entry.id)).toEqual(['GET:/double-locked']);
    expect(result.added.map((entry) => entry.id)).not.toContain('GET:/double-locked');
    expect(result.modified.map((entry) => entry.id)).not.toContain('GET:/double-locked');
  });

  it('rejects a full sync that would touch a combined-auth endpoint', async () => {
    writeStoredSpec(simpleSpec);
    await expect(ipcMain._getHandler('renderer:apply-openapi-sync')({}, {
      collectionPath,
      addNewRequests: true,
      removeDeletedRequests: false,
      diff: {
        newSpec: combinedAuthSpec,
        newSpecContent: JSON.stringify(combinedAuthSpec),
        added: [{ id: 'GET:/double-locked', method: 'get', path: '/double-locked' }],
        modified: [],
        removed: []
      },
      mode: 'sync'
    })).rejects.toMatchObject({ code: 'COMBINED_AUTH_UNSUPPORTED' });
  });

  it('rejects restoring a combined-auth endpoint in a batch', async () => {
    writeStoredSpec(combinedAuthSpec);
    await expect(ipcMain._getHandler('renderer:add-missing-endpoints')({}, {
      collectionPath,
      endpoints: [{ id: 'GET:/double-locked', method: 'get', path: '/double-locked' }]
    })).rejects.toMatchObject({ code: 'COMBINED_AUTH_UNSUPPORTED' });

    // Nothing was written before the refusal.
    expect(fs.existsSync(fileOf('Double locked'))).toBe(false);
  });

  it('rejects resetting a combined-auth endpoint in a batch', async () => {
    writeStoredSpec(combinedAuthSpec);
    writeRequest('Single scheme', combinedAuthSpec);
    const requestPath = fileOf('Single scheme');
    const before = fs.readFileSync(requestPath, 'utf8');

    await expect(ipcMain._getHandler('renderer:reset-endpoints-to-spec')({}, {
      collectionPath,
      endpoints: [{
        id: 'GET:/double-locked',
        method: 'get',
        path: '/double-locked',
        pathname: path.join(collectionPath, 'Double locked.bru')
      }]
    })).rejects.toMatchObject({ code: 'COMBINED_AUTH_UNSUPPORTED' });

    // Existing files are left untouched by a blocked batch.
    expect(fs.readFileSync(requestPath, 'utf8')).toBe(before);
  });
});
