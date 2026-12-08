// Mock dependencies before requiring the module
jest.mock('../../src/utils/oauth2', () => ({
  getOAuth2TokenUsingAuthorizationCode: jest.fn(),
  getOAuth2TokenUsingClientCredentials: jest.fn(),
  getOAuth2TokenUsingPasswordCredentials: jest.fn()
}));

const { prepareWsRequest } = require('../../src/ipc/network/ws-event-handlers');
const {
  getOAuth2TokenUsingClientCredentials,
  getOAuth2TokenUsingPasswordCredentials
} = require('../../src/utils/oauth2');

describe('prepareWsRequest: API Key Query Params', () => {
  const createMockItem = (authConfig = {}) => ({
    uid: 'test-item-uid',
    request: {
      url: 'ws://localhost:3001',
      headers: [],
      body: {
        mode: 'raw',
        ws: []
      },
      auth: authConfig,
      vars: { req: [], res: [] },
      script: { req: '', res: '' }
    }
  });

  const createMockCollection = (collectionAuth = null) => ({
    uid: 'test-collection-uid',
    pathname: '/test/path',
    root: {
      request: {
        headers: [],
        auth: collectionAuth || { mode: 'none' }
      }
    },
    brunoConfig: {},
    globalEnvironmentVariables: {},
    promptVariables: {},
    items: []
  });

  describe('API Key with Query Params placement', () => {
    it('should append API key to URL when placement is queryparams', async () => {
      const item = createMockItem({
        mode: 'apikey',
        apikey: {
          key: 'apiKey',
          value: 'test-api-key-123',
          placement: 'queryparams'
        }
      });
      const collection = createMockCollection();
      const environment = { variables: [] };
      const runtimeVariables = {};

      const result = await prepareWsRequest(item, collection, environment, runtimeVariables);

      expect(result.url).toContain('apiKey=test-api-key-123');
      expect(result.url).toBe('ws://localhost:3001/?apiKey=test-api-key-123');
    });
  });
});

describe('prepareWsRequest: OAuth2 token placement', () => {
  const createMockItem = (oauth2 = {}) => ({
    uid: 'test-item-uid',
    request: {
      url: 'ws://localhost:3001/ws?foo=bar',
      headers: [],
      body: {
        mode: 'raw',
        ws: []
      },
      auth: {
        mode: 'oauth2',
        oauth2: {
          grantType: 'client_credentials',
          accessTokenUrl: 'http://localhost:9999/token',
          clientId: 'client-id',
          clientSecret: 'client-secret',
          credentialsId: 'creds-1',
          tokenPlacement: 'url',
          tokenQueryKey: 'access_token',
          tokenHeaderPrefix: 'Bearer',
          autoFetchToken: true,
          autoRefreshToken: true,
          ...oauth2
        }
      },
      vars: { req: [], res: [] },
      script: { req: '', res: '' }
    }
  });

  const createMockCollection = () => ({
    uid: 'test-collection-uid',
    pathname: '/test/path',
    root: {
      request: {
        headers: [],
        auth: { mode: 'none' }
      }
    },
    brunoConfig: {},
    globalEnvironmentVariables: {},
    promptVariables: {},
    items: []
  });

  beforeEach(() => {
    jest.clearAllMocks();
    getOAuth2TokenUsingClientCredentials.mockResolvedValue({
      credentials: { access_token: 'tok-1', token_type: 'Bearer', expires_in: 3600 },
      url: 'http://localhost:9999/token',
      credentialsId: 'creds-1',
      debugInfo: { data: [] }
    });
    getOAuth2TokenUsingPasswordCredentials.mockResolvedValue({
      credentials: { access_token: 'tok-1', token_type: 'Bearer', expires_in: 3600 },
      url: 'http://localhost:9999/token',
      credentialsId: 'creds-1',
      debugInfo: { data: [] }
    });
  });

  it('applies the token to the prepared handshake URL when placement is query params', async () => {
    const item = createMockItem();
    const result = await prepareWsRequest(item, createMockCollection(), { variables: [] }, {});

    const url = new URL(result.url);
    expect(url.searchParams.get('access_token')).toBe('tok-1');
    expect(url.searchParams.get('foo')).toBe('bar');
  });

  it('does not mutate the request model being edited', async () => {
    const item = createMockItem();
    const originalUrl = item.request.url;

    await prepareWsRequest(item, createMockCollection(), { variables: [] }, {});

    expect(item.request.url).toBe(originalUrl);
  });

  it('sets the Authorization header when placement is header', async () => {
    const item = createMockItem({ tokenPlacement: 'header' });
    const result = await prepareWsRequest(item, createMockCollection(), { variables: [] }, {});

    expect(result.headers['Authorization']).toBe('Bearer tok-1');
    expect(result.url).not.toContain('access_token=');
  });

  it('does not poison the URL or headers when authorization fails', async () => {
    getOAuth2TokenUsingClientCredentials.mockResolvedValue({
      credentials: null,
      url: 'http://localhost:9999/token',
      credentialsId: 'creds-1'
    });
    const item = createMockItem();
    const result = await prepareWsRequest(item, createMockCollection(), { variables: [] }, {});

    expect(result.url).not.toContain('access_token=');
    expect(result.headers['Authorization']).toBeUndefined();
  });

  it('uses the id_token when tokenSource is id_token', async () => {
    getOAuth2TokenUsingClientCredentials.mockResolvedValue({
      credentials: { access_token: 'tok-access', id_token: 'tok-id', token_type: 'Bearer' },
      url: 'http://localhost:9999/token',
      credentialsId: 'creds-1'
    });
    const item = createMockItem({ tokenSource: 'id_token' });
    const result = await prepareWsRequest(item, createMockCollection(), { variables: [] }, {});

    expect(new URL(result.url).searchParams.get('access_token')).toBe('tok-id');
  });
});
