const { getStatements, withSecureDelete } = require('../sqlite');
const { requestResponseFiles } = require('../request-response-files');
const { ArchiveOwnership } = require('./ownership');

class RunnerExchanges {
  #ownership = new ArchiveOwnership();

  // The runner IPC calls this once per batch so the whole run shares one ownership lease.
  // Starting a run also supersedes any generation left by a previous (possibly still finishing)
  // run for the same collection.
  beginRun(collectionUid) {
    return this.#ownership.beginRun(collectionUid);
  }

  async store({ requestUid, eventData = {}, requestSent = null, responseReceived = null, disableParsingResponseJson = false, runLease = null }) {
    const collectionUid = eventData?.collectionUid;
    // A batch passes its run lease so every request of the run shares ownership. Stores invoked
    // without one (tests, direct callers) inherit the generation current at call time.
    const lease = runLease ?? this.#ownership.lease(collectionUid);

    // 1. Stage the request body, response body and response preview metadata as one archive.
    //    The file store rolls its own partial writes back; `write` also rolls earlier entries
    //    back if a later entry fails, so a failed half-archive leaves no ownerless files.
    let fileIds;
    try {
      fileIds = await requestResponseFiles.write({
        request: requestSent,
        response: responseReceived,
        disableParsingResponseJson
      });
    } catch (error) {
      console.error('[runner] failed to stage exchange', requestUid, error);
      return false;
    }

    // 2. Ownership fence. Clearing results or replacing the run advances the generation while
    //    the (often large, binary) payloads were still being written. The superseded execution
    //    may finish its network work, but its archive is discarded and no index row is created,
    //    so a late save cannot resurrect cleared records.
    if (!this.#ownership.isCurrent(lease)) {
      await this.#discardStaged(fileIds, requestUid, 'superseded by a clear or replacement run');
      return false;
    }

    // 3. Commit the index row. The fence check above and this synchronous statement are the
    //    single commit point with no await between them, so a clear cannot interleave here.
    try {
      getStatements().execute('upsert_runner_response', {
        request_uid: requestUid,
        collection_uid: collectionUid,
        iteration_index: eventData?.iterationIndex ?? 0,
        request_file_id: fileIds.requestFileId,
        response_file_id: fileIds.responseFileId,
        body_file_id: fileIds.bodyFileId
      });
    } catch (error) {
      console.error('[runner] failed to commit exchange index', requestUid, error);
      await this.#discardStaged(fileIds, requestUid, 'index commit failed');
      return false;
    }

    return true;
  }

  async read(requestUid, maxPreviewSizeMB) {
    const row = getStatements().execute('get_runner_response', { request_uid: requestUid });
    if (!row) return null;
    const { request, response } = await requestResponseFiles.read(row, { storedIn: 'runner', storedRequestUid: requestUid, maxPreviewSizeMB });
    return { requestSent: request, responseReceived: response };
  }

  saveBody(requestUid, filePath) {
    return requestResponseFiles.saveBody(getStatements().execute('get_runner_response', { request_uid: requestUid }), filePath);
  }

  clearForCollection(collectionUid) {
    // Revoke ownership before touching rows: any save still staging for the previous generation
    // hits the fence and rolls its files back instead of committing after the delete.
    this.#ownership.revokeCollection(collectionUid);
    return this.#clear('list_runner_response_files_for_collection', 'delete_runner_responses_for_collection', { collection_uid: collectionUid });
  }

  clearAll() {
    this.#ownership.revokeAll();
    return this.#clear('list_runner_response_files', 'delete_runner_responses');
  }

  #clear(listStatement, deleteStatement, params) {
    return withSecureDelete(async () => {
      const rows = getStatements().execute(listStatement, params);
      getStatements().execute(deleteStatement, params);
      await requestResponseFiles.remove(rows);
    });
  }

  // Best-effort compensation for a staged archive that never reached the index: removes its
  // files rows and spilled bytes so no ownerless file or dangling row remains.
  async #discardStaged(fileIds, requestUid, reason) {
    try {
      await requestResponseFiles.remove([fileIds]);
    } catch (error) {
      console.error(`[runner] failed to discard staged exchange for ${requestUid} (${reason})`, error);
    }
  }
}

module.exports = { runnerExchanges: new RunnerExchanges() };
