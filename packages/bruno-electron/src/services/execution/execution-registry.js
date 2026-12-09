const { ConcurrencyLimiter } = require('./concurrency-limiter');

/**
 * Execution lifecycle registry.
 *
 * One `ExecutionContext` is created per top-level `send-http-request`
 * invocation. Every sub-request started by a script (`bru.sendRequest` /
 * `bru.runRequest`) inside that invocation is registered on the same context,
 * which gives the Stop button a single handle to:
 *
 *   1. abort the parent request and every in-flight child,
 *   2. reject every child still queued at the concurrency limiter,
 *   3. stop the user script (the QuickJS promise rejects on abort),
 *   4. freeze the context so late callbacks of the old execution can no longer
 *      push variable updates or timeline rows into a newer execution.
 *
 * A context is keyed by the parent request's cancel token uid, which the
 * renderer already receives in the `request-queued` event and sends back via
 * `cancel-http-request`.
 */

const EXECUTION_CANCEL_REASON = 'EXECUTION_CANCELLED';

class ExecutionCancelledError extends Error {
  constructor(message = 'Request cancelled') {
    super(message);
    this.name = 'ExecutionCancelledError';
    this.code = EXECUTION_CANCEL_REASON;
    this.__isExecutionCancelled = true;
  }
}

const isExecutionCancelled = (error) =>
  Boolean(error) && (error?.code === EXECUTION_CANCEL_REASON || error?.__isExecutionCancelled === true);

class ExecutionContext {
  constructor({ cancelTokenUid, requestUid, maxConcurrent = 4 } = {}) {
    this.cancelTokenUid = cancelTokenUid;
    this.requestUid = requestUid;
    // Root AbortController: its signal is handed to the parent axios call and
    // mirrored into every child so one abort tears the whole tree down.
    this.abortController = new AbortController();
    this.limiter = new ConcurrencyLimiter(maxConcurrent);

    this.cancelled = false;
    this.closed = false;
    this.cancelledAt = null;

    // Child executions (bru.runRequest creates a nested runRequest; bru.sendRequest
    // registers an external call). Keyed by an internal id for deterministic
    // status reporting even if two calls share the same URL.
    this.children = new Map();
    this.childSeq = 0;

    // Snapshot of every external call's lifecycle, so the UI can enumerate
    // completed vs outstanding work after Stop.
    this.entries = [];

    this.onCancelCallbacks = new Set();

    this.abortController.signal.addEventListener('abort', () => {
      this.cancelled = true;
      this.cancelledAt = this.cancelledAt || Date.now();
      this.limiter.drain(new ExecutionCancelledError());
      this.onCancelCallbacks.forEach((cb) => {
        try {
          cb(this);
        } catch (_) {
          /* cancellation callbacks must not break cancellation */
        }
      });
      this.onCancelCallbacks.clear();
    });
  }

  get signal() {
    return this.abortController.signal;
  }

  onCancel(callback) {
    if (this.cancelled) {
      callback(this);
      return () => {};
    }
    this.onCancelCallbacks.add(callback);
    return () => this.onCancelCallbacks.delete(callback);
  }

  /**
   * Register a scripted external call before it is sent. The returned handle
   * is the single place the call reports its terminal state, so a call that
   * was queued, in-flight, finished, failed or aborted is always distinguishable.
   */
  registerChild(meta = {}) {
    const id = `child-${++this.childSeq}`;
    const entry = {
      id,
      source: meta.source || 'sendRequest', // 'sendRequest' | 'runRequest'
      phase: meta.phase || null, // 'pre-request' | 'post-response' | 'tests'
      method: (meta.method || 'GET').toString().toUpperCase(),
      url: meta.url || null,
      startedAt: Date.now(),
      completedAt: null,
      // 'queued' (waiting for a concurrency slot) | 'in-flight' |
      // 'completed' | 'failed' | 'aborted' | 'unverified'
      status: 'queued',
      request: meta.request || null,
      response: null,
      error: null
    };
    this.entries.push(entry);
    this.children.set(id, entry);
    return {
      id,
      entry,
      markInFlight: (request) => {
        entry.status = 'in-flight';
        if (request) {
          entry.request = request;
        }
      },
      complete: (response) => {
        entry.status = 'completed';
        entry.completedAt = Date.now();
        entry.response = response;
      },
      fail: (error) => {
        entry.status = isExecutionCancelled(error) ? 'aborted' : 'failed';
        entry.completedAt = Date.now();
        entry.error = error ? { message: error.message, code: error.code } : null;
      },
      /**
       * Stop happened while the call's effect on the server could not be
       * determined (e.g. the socket was aborted after the request bytes were
       * written but before any response arrived). We must never claim the
       * effect was rolled back.
       */
      markUnverified: (reason) => {
        entry.status = 'unverified';
        entry.completedAt = Date.now();
        entry.error = {
          message: reason || 'Request was stopped after it was sent; server effect unknown',
          code: 'EFFECT_UNVERIFIED'
        };
      }
    };
  }

  /**
   * Guard for any state mutation (variables, timeline, IPC events) produced by
   * this execution. Once the context is cancelled/closed, stale async work
   * from the old run can no longer mutate the app's current state — this is
   * what prevents the "old run overwrites the new run's variables" bug.
   */
  isCurrent() {
    return !this.cancelled && !this.closed;
  }

  throwIfCancelled() {
    if (this.cancelled) {
      throw new ExecutionCancelledError();
    }
  }

  cancel() {
    if (this.cancelled) {
      return;
    }
    this.abortController.abort();
  }

  /**
   * Called when the top-level run settles. After close(), every late callback
   * (e.g. a promise the user script did not await) is fenced off from state.
   */
  close() {
    this.closed = true;
    this.onCancelCallbacks.clear();
  }

  /**
   * Itemised external-call snapshot for the Stop summary / timeline.
   * Entries that were in-flight when the abort landed and never produced a
   * terminal response are explicitly marked unverified rather than silently
   * dropped or falsely reported as cancelled-before-send.
   */
  snapshot() {
    return this.entries.map((entry) => {
      const out = { ...entry };
      if (this.cancelled && (out.status === 'in-flight' || out.status === 'queued')) {
        out.status = out.status === 'in-flight' ? 'unverified' : 'aborted';
        out.completedAt = out.completedAt || this.cancelledAt;
        if (out.status === 'unverified') {
          out.error = {
            message: 'Request was stopped after it was sent; server effect unknown',
            code: 'EFFECT_UNVERIFIED'
          };
        } else {
          out.error = { message: 'Request was stopped before it was sent', code: EXECUTION_CANCEL_REASON };
        }
      }
      return out;
    });
  }
}

const executions = new Map();

const createExecution = (opts) => {
  const context = new ExecutionContext(opts);
  executions.set(context.cancelTokenUid, context);
  return context;
};

const getExecution = (cancelTokenUid) => executions.get(cancelTokenUid);

const removeExecution = (cancelTokenUid) => {
  const context = executions.get(cancelTokenUid);
  if (context) {
    context.close();
    executions.delete(cancelTokenUid);
  }
};

/**
 * Cancel a whole execution tree. Returns the itemised child-call snapshot so
 * the caller (IPC handler / renderer timeline) can show exactly which calls
 * completed, which were aborted before send, and which remain unverified.
 */
const cancelExecution = (cancelTokenUid) => {
  const context = executions.get(cancelTokenUid);
  if (!context) {
    return null;
  }
  context.cancel();
  const snapshot = context.snapshot();
  return { context, snapshot };
};

module.exports = {
  ExecutionContext,
  ExecutionCancelledError,
  EXECUTION_CANCEL_REASON,
  isExecutionCancelled,
  createExecution,
  getExecution,
  removeExecution,
  cancelExecution,
  executions
};
