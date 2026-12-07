const { runnerExchanges } = require('../../services/runner-exchange');

const createRunnerExchangeEmitters = (mainWindow) => {
  const sendRunnerRequestSent = async ({ requestUid, requestSent, eventData, runLease = null }) => {
    const stored = await runnerExchanges.store({ requestUid, eventData, requestSent, runLease });

    mainWindow.webContents.send('main:run-folder-event', {
      type: 'request-sent',
      ...(stored ? {} : { requestSent }),
      ...eventData
    });
  };

  const sendRunnerResponseReceived = async ({ requestUid, responseReceived, error, eventData, disableParsingResponseJson, runLease = null }) => {
    const stored = await runnerExchanges.store({ requestUid, eventData, responseReceived, disableParsingResponseJson, runLease });

    mainWindow.webContents.send('main:run-folder-event', {
      type: 'response-received',
      ...(error ? { error } : {}),
      responseReceived: stored
        ? {
            status: responseReceived?.status,
            statusText: responseReceived?.statusText
          }
        : responseReceived,
      ...eventData
    });
  };

  return { sendRunnerRequestSent, sendRunnerResponseReceived };
};

module.exports = { createRunnerExchangeEmitters };
