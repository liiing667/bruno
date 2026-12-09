/**
 * A small, dependency-free concurrency limiter (semaphore).
 *
 * Fixed local test services may only accept a handful of simultaneous
 * connections (e.g. 4). Firing 12 sub-requests at once would queue at the
 * OS/server layer and blow the latency budget; limiting in-flight work to the
 * service's capacity keeps total time predictable:
 *
 *   ceil(n / capacity) * perRequestDuration
 *
 * The limiter is per execution (see execution-registry.js), so cancelling an
 * execution drains its waiters without touching any other request page.
 */
class ConcurrencyLimiter {
  constructor(maxConcurrent = 4) {
    const limit = Number(maxConcurrent);
    this.maxConcurrent = Number.isInteger(limit) && limit > 0 ? limit : 4;
    this.active = 0;
    this.waiters = [];
    this.drained = false;
  }

  get pending() {
    return this.waiters.length;
  }

  /**
   * Resolve once a slot is available. Rejects with `error` when `drain()` is
   * called before the slot is granted, so queued (never-sent) calls fail fast
   * instead of leaking into a later execution.
   */
  acquire(error) {
    if (this.drained) {
      return Promise.reject(error);
    }
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject, error });
    });
  }

  release() {
    if (this.active > 0) {
      this.active -= 1;
    }
    const next = this.waiters.shift();
    if (!next) {
      return;
    }
    if (this.drained) {
      next.reject(next.error);
      return;
    }
    this.active += 1;
    next.resolve();
  }

  /**
   * Reject every waiter still queued. Slots held by in-flight work are
   * released normally when that work finishes (or is aborted).
   */
  drain(error) {
    this.drained = true;
    const pending = this.waiters;
    this.waiters = [];
    pending.forEach((w) => w.reject(w.error || error));
  }

  /**
   * Run `task` under the limit. Always releases the slot, even on throw.
   */
  async run(task, cancelledError, onSlotAcquired) {
    await this.acquire(cancelledError);
    if (typeof onSlotAcquired === 'function') {
      onSlotAcquired();
    }
    try {
      return await task();
    } finally {
      this.release();
    }
  }
}

module.exports = { ConcurrencyLimiter };
