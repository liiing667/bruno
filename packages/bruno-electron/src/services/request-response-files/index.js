const { copyFile, rm, writeFile } = require('node:fs/promises');
const { safeParseJSON, safeStringifyJSON, parseDataFromResponse } = require('../../utils/common');
const { getFiles } = require('../sqlite');
const { getPreferences } = require('../../store/preferences');

const JSON_CONTENT_TYPE = 'application/json';

class RequestResponseFiles {
  async write({ request = null, response = null, disableParsingResponseJson = false }) {
    const fileIds = { requestFileId: null, responseFileId: null, bodyFileId: null };

    // The payload is one archive unit: request, response preview metadata and body are staged
    // together. If any entry fails after earlier ones were written, roll those entries (their
    // files rows and spilled bytes) back so a half-finished archive leaves no ownerless files.
    try {
      if (request) {
        fileIds.requestFileId = await this.#writeEntry(safeStringifyJSON(request), JSON_CONTENT_TYPE);
      }

      if (response) {
        const { dataBuffer, data, ...rest } = response;
        if (dataBuffer) {
          fileIds.bodyFileId = await this.#writeEntry(Buffer.from(dataBuffer, 'base64'), this.#getContentType(rest.headers));
        }
        fileIds.responseFileId = await this.#writeEntry(safeStringifyJSON({ ...rest, disableParsingResponseJson }), JSON_CONTENT_TYPE);
      }

      return fileIds;
    } catch (error) {
      await this.remove([fileIds]).catch((rollbackError) => {
        console.error('[request-response-files] failed to roll back a staged archive', rollbackError);
      });
      throw error;
    }
  }

  async read({ requestFileId, responseFileId, bodyFileId }, { storedIn, storedRequestUid, maxPreviewSizeMB = getPreferences().response.maxPreviewSizeMB }) {
    const files = getFiles().findMany([requestFileId, responseFileId, bodyFileId].filter(Boolean));
    const bodyFile = files.get(bodyFileId);

    // A body id that no longer resolves is a dangling index: surface the loss instead of
    // rebuilding an empty body that could be mistaken for a legitimately empty response.
    if (bodyFileId && !bodyFile) {
      throw new Error('The stored response body is missing from the file store');
    }

    const isBodyHeldBack = (bodyFile?.size ?? 0) > maxPreviewSizeMB * 1024 * 1024;
    const [request, response] = await Promise.all([
      files.get(requestFileId)?.read(),
      files.get(responseFileId)?.read()
    ]);
    let body = null;
    if (!isBodyHeldBack && bodyFile) {
      try {
        body = await bodyFile.read();
      } catch (error) {
        throw this.#missingBodyError(error);
      }
    }

    return {
      request: this.#parseJson(request),
      response: this.#rebuildResponse(response, body, isBodyHeldBack ? { storedIn, storedRequestUid } : null)
    };
  }

  async saveBody(fileIds, filePath) {
    if (!fileIds?.responseFileId) throw new Error('The stored response could not be found');

    const bodyFile = fileIds.bodyFileId ? getFiles().findMany([fileIds.bodyFileId]).get(fileIds.bodyFileId) : null;

    // A referenced body whose file record is gone is a dangling index: fail loudly rather than
    // export an empty file that hides a lost (possibly binary) response. A response with no body
    // id at all (e.g. 204) still exports an intentional empty file.
    if (fileIds.bodyFileId && !bodyFile) {
      throw new Error('The stored response body is missing from the file store');
    }

    if (bodyFile?.path) {
      try {
        await copyFile(bodyFile.path, filePath);
      } catch (error) {
        await rm(filePath, { force: true }).catch(() => undefined);
        throw this.#missingBodyError(error);
      }
    } else {
      try {
        await writeFile(filePath, bodyFile ? await bodyFile.read() : Buffer.alloc(0));
      } catch (error) {
        await rm(filePath, { force: true }).catch(() => undefined);
        throw this.#missingBodyError(error);
      }
    }
  }

  #missingBodyError(error) {
    if (error?.code === 'ENOENT' || /no such file|missing from the file store/i.test(error?.message ?? '')) {
      return new Error('The stored response body is missing from the file store');
    }
    return error;
  }

  remove(fileIdsList) {
    const ids = fileIdsList.flatMap(({ requestFileId, responseFileId, bodyFileId }) => [requestFileId, responseFileId, bodyFileId]).filter(Boolean);
    return Promise.all(ids.map((id) => getFiles().remove(id)));
  }

  async #writeEntry(data, contentType) {
    const entry = await getFiles().write(data, { contentType });
    return entry ? entry.id : null;
  }

  #parseJson(entry) {
    return entry ? safeParseJSON(Buffer.from(entry).toString()) : null;
  }

  #rebuildResponse(entry, body, heldBackLocation) {
    if (!entry) return null;

    const { disableParsingResponseJson, ...response } = this.#parseJson(entry);
    if (heldBackLocation) {
      return { ...response, data: null, dataBuffer: null, isBodyHeldBack: true, ...heldBackLocation };
    }

    const dataBuffer = body ? Buffer.from(body) : Buffer.alloc(0);
    const { data } = parseDataFromResponse({ data: dataBuffer, headers: response.headers || {} }, disableParsingResponseJson);
    return { ...response, data, dataBuffer: dataBuffer.toString('base64') };
  }

  #getContentType(headers) {
    const entries = headers && typeof headers === 'object' ? Object.entries(headers) : [];
    const found = entries.find(([name]) => String(name).toLowerCase() === 'content-type');
    return found ? found[1] : null;
  }
}

module.exports = { requestResponseFiles: new RequestResponseFiles() };
