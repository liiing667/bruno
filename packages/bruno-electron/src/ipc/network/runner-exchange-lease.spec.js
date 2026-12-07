jest.mock('electron', () => ({
  ipcMain: { handle: jest.fn(), on: jest.fn() },
  app: {
    on: jest.fn(),
    getPath: jest.fn(() => require('node:os').tmpdir()),
    getVersion: jest.fn(() => '1.0.0')
  }
}));

jest.mock('../../services/sqlite', () => ({ getStatements: jest.fn(), getFiles: jest.fn() }));

describe('runner exchange emitter run-lease wiring', () => {
  let createRunnerExchangeEmitters;
  let runnerExchanges;
  let mainWindow;
  let errorSpy;

  beforeEach(() => {
    jest.resetModules();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    ({ createRunnerExchangeEmitters } = require('./runner-exchange'));
    ({ runnerExchanges } = require('../../services/runner-exchange'));
    mainWindow = { webContents: { send: jest.fn() } };
  });

  afterEach(() => {
    errorSpy.mockRestore();
    jest.restoreAllMocks();
  });

  it('forwards the run lease to the archive store and keeps it out of renderer events', async () => {
    const storeSpy = jest.spyOn(runnerExchanges, 'store').mockResolvedValue(true);
    const { sendRunnerRequestSent, sendRunnerResponseReceived } = createRunnerExchangeEmitters(mainWindow);
    const runLease = { collectionUid: 'col-1', generation: 7, globalGeneration: 0 };
    const eventData = { collectionUid: 'col-1', folderUid: null, itemUid: 'item-1' };

    await sendRunnerRequestSent({ requestUid: 'run-1', requestSent: { method: 'GET', url: 'https://example.com' }, eventData, runLease });
    expect(storeSpy).toHaveBeenCalledWith(expect.objectContaining({ requestUid: 'run-1', runLease }));

    await sendRunnerResponseReceived({
      requestUid: 'run-1',
      responseReceived: { status: 200, statusText: 'OK' },
      eventData,
      runLease
    });
    expect(storeSpy).toHaveBeenLastCalledWith(expect.objectContaining({ requestUid: 'run-1', runLease }));

    const payloads = mainWindow.webContents.send.mock.calls.map((call) => call[1]);
    expect(payloads).toHaveLength(2);
    for (const payload of payloads) {
      expect(payload).not.toHaveProperty('runLease');
      expect(payload).toMatchObject({ collectionUid: 'col-1', itemUid: 'item-1' });
    }
  });

  it('defaults to no lease when callers do not pass one (backwards compatible)', async () => {
    const storeSpy = jest.spyOn(runnerExchanges, 'store').mockResolvedValue(false);
    const { sendRunnerRequestSent } = createRunnerExchangeEmitters(mainWindow);

    await sendRunnerRequestSent({ requestUid: 'run-2', requestSent: { method: 'GET' }, eventData: { collectionUid: 'col-1' } });

    expect(storeSpy).toHaveBeenCalledWith(expect.objectContaining({ requestUid: 'run-2', runLease: null }));
    // A failed/non-committed store still forwards the full payload to the renderer event.
    const payload = mainWindow.webContents.send.mock.calls[0][1];
    expect(payload).toMatchObject({ type: 'request-sent', requestSent: { method: 'GET' } });
  });
});
