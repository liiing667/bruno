// Archive ownership for runner result exchanges.
//
// Every collection run owns a monotonically increasing generation. An exchange archive (request
// payload, response body and response preview metadata) is staged against the lease it was given;
// the index row is only committed while that lease is still current. Clearing a collection's
// results or starting a replacement run advances the generation, so saves still in flight from
// the previous run fail their fence, roll their staged files back and never resurrect records.
// The old execution is allowed to finish its network work, but it can no longer own an archive.
class ArchiveOwnership {
  // collectionUid -> current generation (absent is 0)
  #generations = new Map();
  // Advanced by clearAll so a single fence covers every collection at once.
  #globalGeneration = 0;

  // Opens a new run round for a collection. The returned lease is carried by every archive
  // store of that run and supersedes any lease held by an earlier run.
  beginRun(collectionUid) {
    return this.#issue(collectionUid);
  }

  // Clears a collection's results: invalidate the generation the in-flight saves belong to.
  revokeCollection(collectionUid) {
    return this.#issue(collectionUid);
  }

  // Clears every collection at once.
  revokeAll() {
    this.#globalGeneration += 1;
    for (const collectionUid of this.#generations.keys()) {
      this.#generations.set(collectionUid, (this.#generations.get(collectionUid) ?? 0) + 1);
    }
  }

  // A store that is not bound to a run lease inherits the generation current at call time.
  // Capturing the lease before the async file writes closes the window where a clear lands
  // while a large binary body is still being written.
  lease(collectionUid) {
    return {
      collectionUid,
      generation: this.#generations.get(collectionUid) ?? 0,
      globalGeneration: this.#globalGeneration
    };
  }

  isCurrent(lease) {
    if (!lease || typeof lease !== 'object') return false;
    if (typeof lease.collectionUid !== 'string' || lease.collectionUid === '') return false;
    if (lease.globalGeneration !== this.#globalGeneration) return false;
    return (this.#generations.get(lease.collectionUid) ?? 0) === lease.generation;
  }

  #issue(collectionUid) {
    const generation = (this.#generations.get(collectionUid) ?? 0) + 1;
    this.#generations.set(collectionUid, generation);
    return {
      collectionUid,
      generation,
      globalGeneration: this.#globalGeneration
    };
  }
}

module.exports = { ArchiveOwnership };
