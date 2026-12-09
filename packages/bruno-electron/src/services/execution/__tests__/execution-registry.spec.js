const {
  createExecution,
  getExecution,
  removeExecution,
  cancelExecution,
  ExecutionCancelledError,
  isExecutionCancelled
} = require('../execution-registry');

describe('ExecutionContext', () => {
  test('abort flips the guard and drains queued work', async () => {
    const ctx = createExecution({ cancelTokenUid: 't1', requestUid: 'r1', maxConcurrent: 2 });
    expect(ctx.isCurrent()).toBe(true);

    await ctx.limiter.acquire(new ExecutionCancelledError());
    await ctx.limiter.acquire(new ExecutionCancelledError());
    const queued = ctx.limiter.acquire(new ExecutionCancelledError());

    cancelExecution('t1');

    expect(ctx.cancelled).toBe(true);
    expect(ctx.isCurrent()).toBe(false);
    expect(ctx.signal.aborted).toBe(true);
    await expect(queued).rejects.toMatchObject({ code: 'EXECUTION_CANCELLED' });
    queued.catch((error) => expect(isExecutionCancelled(error)).toBe(true));
  });

  test('snapshot distinguishes completed, aborted-before-send and unverified calls', () => {
    const ctx = createExecution({ cancelTokenUid: 't2', requestUid: 'r2' });

    const done = ctx.registerChild({ method: 'GET', url: 'http://x/done' });
    done.markInFlight();
    done.complete({ status: 200 });

    const inflight = ctx.registerChild({ method: 'POST', url: 'http://x/inflight' });
    inflight.markInFlight();

    const queued = ctx.registerChild({ method: 'GET', url: 'http://x/queued' });

    const { snapshot } = cancelExecution('t2');

    expect(snapshot.map((e) => e.status)).toEqual(['completed', 'unverified', 'aborted']);
    expect(snapshot[1].error.code).toBe('EFFECT_UNVERIFIED');
    expect(snapshot[2].error.code).toBe('EXECUTION_CANCELLED');
  });

  test('a failed call is recorded as failed, not aborted', () => {
    const ctx = createExecution({ cancelTokenUid: 't3', requestUid: 'r3' });
    const handle = ctx.registerChild({ url: 'http://x/fail' });
    handle.markInFlight();
    handle.fail(new Error('socket hang up'));

    const { snapshot } = cancelExecution('t3');
    expect(snapshot[0].status).toBe('failed');
    expect(snapshot[0].error.message).toBe('socket hang up');
  });

  test('cancelExecution returns null for an unknown token', () => {
    expect(cancelExecution('nope')).toBeNull();
  });

  test('removeExecution closes the context and unregisters it', () => {
    const ctx = createExecution({ cancelTokenUid: 't4', requestUid: 'r4' });
    expect(getExecution('t4')).toBe(ctx);

    removeExecution('t4');

    expect(getExecution('t4')).toBeUndefined();
    expect(ctx.isCurrent()).toBe(false);
  });

  test('onCancel callbacks fire once on cancel, immediately if already cancelled', () => {
    const ctx = createExecution({ cancelTokenUid: 't5', requestUid: 'r5' });
    const calls = [];
    ctx.onCancel(() => calls.push('first'));
    ctx.cancel();
    ctx.onCancel(() => calls.push('late'));
    expect(calls).toEqual(['first', 'late']);
  });

  test('isExecutionCancelled recognises the error shape', () => {
    expect(isExecutionCancelled(new ExecutionCancelledError())).toBe(true);
    expect(isExecutionCancelled({ code: 'EXECUTION_CANCELLED' })).toBe(true);
    expect(isExecutionCancelled(new Error('ordinary'))).toBe(false);
    expect(isExecutionCancelled(null)).toBe(false);
  });
});
