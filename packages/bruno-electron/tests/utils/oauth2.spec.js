// In-memory oauth2 store so tests can seed and inspect persisted credentials
const mockStoreData = new Map();
const mockStoreKey = ({ collectionUid, url, credentialsId }) => `${collectionUid}|${url}|${credentialsId}`;

jest.mock('../../src/store/oauth2', () => {
  return jest.fn().mockImplementation(() => ({
    getCredentialsForCollection: (key) => mockStoreData.get(mockStoreKey(key)) || null,
    updateCredentialsForCollection: ({ collectionUid, url, credentialsId, credentials }) => {
      mockStoreData.set(mockStoreKey({ collectionUid, url, credentialsId }), credentials);
    },
    clearCredentialsForCollection: (key) => mockStoreData.delete(mockStoreKey(key)),
    clearCredentialsByCredentialsId: ({ collectionUid, credentialsId }) => {
      for (const k of [...mockStoreData.keys()]) {
        if (k.startsWith(`${collectionUid}|`) && k.endsWith(`|${credentialsId}`)) mockStoreData.delete(k);
      }
    },
    getSessionIdOfCollection: () => 'session-id'
  }));
});

jest.mock('../../src/store/preferences', () => ({
  preferencesUtil: {
    shouldUseSystemBrowser: () => false,
    shouldVerifyTls: () => true
  }
}));

jest.mock('../../src/ipc/network/authorize-user-in-window', () => ({
  authorizeUserInWindow: jest.fn()
}));

jest.mock('../../src/ipc/network/authorize-user-in-system-browser', () => ({
  authorizeUserInSystemBrowser: jest.fn()
}));

jest.mock('../../src/ipc/network/axios-instance', () => ({
  makeAxiosInstance: jest.fn()
}));

const { makeAxiosInstance } = require('../../src/ipc/network/axios-instance');
const {
  isTokenExpired,
  getOAuth2TokenUsingClientCredentials,
  refreshOauth2Token,
  persistOauth2Credentials,
  getStoredOauth2Credentials,
  clearOauth2Credentials
} = require('../../src/utils/oauth2');

const TOKEN_URL = 'http://localhost:9999/token';
const COLLECTION_UID = 'col-1';
const CREDS_ID = 'creds-1';

const makeRequest = () => ({
  oauth2: {
    grantType: 'client_credentials',
    accessTokenUrl: TOKEN_URL,
    clientId: 'client-id',
    clientSecret: 'client-secret',
    credentialsId: CREDS_ID,
    autoFetchToken: true,
    autoRefreshToken: true
  }
});

const tokenResponse = (body) => ({
  url: TOKEN_URL,
  headers: {},
  status: 200,
  statusText: 'OK',
  data: Buffer.from(JSON.stringify(body)),
  config: { url: TOKEN_URL, headers: {}, data: '' }
});

describe('isTokenExpired', () => {
  it('treats a token without access_token as expired', () => {
    expect(isTokenExpired({})).toBe(true);
    expect(isTokenExpired(null)).toBe(true);
  });

  it('treats expires_in of 0 as immediately expired', () => {
    expect(isTokenExpired({ access_token: 'x', expires_in: 0, created_at: Date.now() })).toBe(true);
  });

  it('treats missing expires_in as no expiry information', () => {
    expect(isTokenExpired({ access_token: 'x', created_at: Date.now() })).toBe(false);
  });

  it('treats a token within its lifetime as valid', () => {
    expect(isTokenExpired({ access_token: 'x', expires_in: 3600, created_at: Date.now() })).toBe(false);
  });

  it('treats a token past its lifetime as expired', () => {
    expect(isTokenExpired({ access_token: 'x', expires_in: 1, created_at: Date.now() - 5000 })).toBe(true);
  });
});

describe('oauth2 credential renewal', () => {
  beforeEach(() => {
    mockStoreData.clear();
    jest.clearAllMocks();
  });

  it('reuses valid stored credentials without hitting the token URL', async () => {
    persistOauth2Credentials({
      collectionUid: COLLECTION_UID,
      url: TOKEN_URL,
      credentialsId: CREDS_ID,
      credentials: { access_token: 'stored-token', expires_in: 3600 }
    });

    const result = await getOAuth2TokenUsingClientCredentials({ request: makeRequest(), collectionUid: COLLECTION_UID, certsAndProxyConfigForTokenUrl: {}, certsAndProxyConfigForRefreshUrl: {} });

    expect(result.credentials.access_token).toBe('stored-token');
    expect(makeAxiosInstance).not.toHaveBeenCalled();
  });

  it('fetches a new token when expires_in is 0 (immediately expired)', async () => {
    persistOauth2Credentials({
      collectionUid: COLLECTION_UID,
      url: TOKEN_URL,
      credentialsId: CREDS_ID,
      credentials: { access_token: 'old-token', expires_in: 0 }
    });
    const axiosInstance = jest.fn().mockResolvedValue(tokenResponse({ access_token: 'fresh-token', expires_in: 3600 }));
    makeAxiosInstance.mockReturnValue(axiosInstance);

    const result = await getOAuth2TokenUsingClientCredentials({ request: makeRequest(), collectionUid: COLLECTION_UID, certsAndProxyConfigForTokenUrl: {}, certsAndProxyConfigForRefreshUrl: {} });

    expect(result.credentials.access_token).toBe('fresh-token');
    expect(axiosInstance).toHaveBeenCalledTimes(1);
    expect(getStoredOauth2Credentials({ collectionUid: COLLECTION_UID, url: TOKEN_URL, credentialsId: CREDS_ID }).access_token).toBe('fresh-token');
  });

  it('shares a single token request between concurrent callers', async () => {
    clearOauth2Credentials({ collectionUid: COLLECTION_UID, url: TOKEN_URL, credentialsId: CREDS_ID });
    let resolveRequest;
    const axiosInstance = jest.fn().mockImplementation(
      () => new Promise((resolve) => { resolveRequest = resolve; })
    );
    makeAxiosInstance.mockReturnValue(axiosInstance);

    const p1 = getOAuth2TokenUsingClientCredentials({ request: makeRequest(), collectionUid: COLLECTION_UID, certsAndProxyConfigForTokenUrl: {}, certsAndProxyConfigForRefreshUrl: {} });
    const p2 = getOAuth2TokenUsingClientCredentials({ request: makeRequest(), collectionUid: COLLECTION_UID, certsAndProxyConfigForTokenUrl: {}, certsAndProxyConfigForRefreshUrl: {} });
    await new Promise((r) => setTimeout(r, 10));
    resolveRequest(tokenResponse({ access_token: 'shared-token', expires_in: 3600 }));
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(axiosInstance).toHaveBeenCalledTimes(1);
    expect(r1.credentials.access_token).toBe('shared-token');
    expect(r2.credentials.access_token).toBe('shared-token');
  });

  it('clears the in-flight entry after a failure so a retry can recover', async () => {
    clearOauth2Credentials({ collectionUid: COLLECTION_UID, url: TOKEN_URL, credentialsId: CREDS_ID });
    const axiosInstance = jest
      .fn()
      .mockResolvedValueOnce(tokenResponse({ error: 'temporarily_unavailable' }))
      .mockResolvedValueOnce(tokenResponse({ access_token: 'recovered-token', expires_in: 3600 }));
    makeAxiosInstance.mockReturnValue(axiosInstance);

    const first = await getOAuth2TokenUsingClientCredentials({ request: makeRequest(), collectionUid: COLLECTION_UID, certsAndProxyConfigForTokenUrl: {}, certsAndProxyConfigForRefreshUrl: {} });
    expect(first.credentials?.access_token).toBeUndefined();
    expect(getStoredOauth2Credentials({ collectionUid: COLLECTION_UID, url: TOKEN_URL, credentialsId: CREDS_ID })).toBeNull();

    const second = await getOAuth2TokenUsingClientCredentials({ request: makeRequest(), collectionUid: COLLECTION_UID, certsAndProxyConfigForTokenUrl: {}, certsAndProxyConfigForRefreshUrl: {} });
    expect(second.credentials.access_token).toBe('recovered-token');
    expect(axiosInstance).toHaveBeenCalledTimes(2);
  });

  it('shares a single refresh between concurrent callers', async () => {
    persistOauth2Credentials({
      collectionUid: COLLECTION_UID,
      url: TOKEN_URL,
      credentialsId: CREDS_ID,
      credentials: { access_token: 'old-token', refresh_token: 'rt-1', expires_in: 0 }
    });
    let resolveRequest;
    const axiosInstance = jest.fn().mockImplementation(
      () => new Promise((resolve) => { resolveRequest = resolve; })
    );
    makeAxiosInstance.mockReturnValue(axiosInstance);

    const p1 = getOAuth2TokenUsingClientCredentials({ request: makeRequest(), collectionUid: COLLECTION_UID, certsAndProxyConfigForTokenUrl: {}, certsAndProxyConfigForRefreshUrl: {} });
    const p2 = getOAuth2TokenUsingClientCredentials({ request: makeRequest(), collectionUid: COLLECTION_UID, certsAndProxyConfigForTokenUrl: {}, certsAndProxyConfigForRefreshUrl: {} });
    await new Promise((r) => setTimeout(r, 10));
    resolveRequest(tokenResponse({ access_token: 'refreshed-token', refresh_token: 'rt-2', expires_in: 3600 }));
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(axiosInstance).toHaveBeenCalledTimes(1);
    expect(r1.credentials.access_token).toBe('refreshed-token');
    expect(r2.credentials.access_token).toBe('refreshed-token');
  });

  it('does not let a stale refresh response overwrite newer credentials', async () => {
    persistOauth2Credentials({
      collectionUid: COLLECTION_UID,
      url: TOKEN_URL,
      credentialsId: CREDS_ID,
      credentials: { access_token: 'old-token', refresh_token: 'rt-A', expires_in: 0 }
    });
    let resolveRequest;
    const axiosInstance = jest.fn().mockImplementation(
      () => new Promise((resolve) => { resolveRequest = resolve; })
    );
    makeAxiosInstance.mockReturnValue(axiosInstance);

    const refreshPromise = refreshOauth2Token({ requestCopy: makeRequest(), collectionUid: COLLECTION_UID, certsAndProxyConfig: {} });
    await new Promise((r) => setTimeout(r, 10));

    // a newer refresh completes while the stale one is still in flight
    persistOauth2Credentials({
      collectionUid: COLLECTION_UID,
      url: TOKEN_URL,
      credentialsId: CREDS_ID,
      credentials: { access_token: 'newer-token', refresh_token: 'rt-B', expires_in: 3600 }
    });

    resolveRequest(tokenResponse({ access_token: 'stale-token', refresh_token: 'rt-A2', expires_in: 3600 }));
    const result = await refreshPromise;

    expect(result.credentials.access_token).toBe('newer-token');
    expect(getStoredOauth2Credentials({ collectionUid: COLLECTION_UID, url: TOKEN_URL, credentialsId: CREDS_ID }).refresh_token).toBe('rt-B');
  });
});
