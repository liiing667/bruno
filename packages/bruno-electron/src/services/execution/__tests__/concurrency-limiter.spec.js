const { ConcurrencyLimiter } = require('../concurrency-limiter');

describe('ConcurrencyLimiter', () => {
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  test('never runs more tasks than the configured capacity', async () => {
    const limiter = new ConcurrencyLimiter(4);
    let active = 0;
    let maxActive = 0;

    const tasks = Array.from({ length: 12 }, () =>
      limiter.run(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await delay(20);
        active -= 1;
      }, new Error('cancelled'))
    );

    await Promise.all(tasks);
    expect(maxActive).toBe(4);
  });

  test('12 tasks at capacity 4 finish in three waves', async () => {
    const limiter = new ConcurrencyLimiter(4);
    const started = Date.now();

    await Promise.all(
      Array.from({ length: 12 }, () => limiter.run(() => delay(30), new Error('cancelled')))
    );

    // 3 waves * 30ms = 90ms; allow scheduling slack but never a fourth wave.
    expect(Date.now() - started).toBeGreaterThanOrEqual(85);
    expect(Date.now() - started).toBeLessThan(200);
  });

  test('drain() rejects queued waiters but lets in-flight work finish', async () => {
    const limiter = new ConcurrencyLimiter(2);
    const cancelError = new Error('stopped');

    await Promise.all([limiter.acquire(cancelError), limiter.acquire(cancelError)]);
    const queued = limiter.acquire(cancelError);

    limiter.drain(cancelError);

    await expect(queued).rejects.toBe(cancelError);
    limiter.release();
    limiter.release();
    expect(limiter.active).toBe(0);
  });

  test('acquire after drain rejects immediately', async () => {
    const limiter = new ConcurrencyLimiter(2);
    const cancelError = new Error('stopped');
    limiter.drain(cancelError);
    await expect(limiter.acquire(cancelError)).rejects.toBe(cancelError);
  });

  test('run() always releases its slot, even when the task throws', async () => {
    const limiter = new ConcurrencyLimiter(1);
    await expect(
      limiter.run(async () => {
        throw new Error('boom');
      }, new Error('cancelled'))
    ).rejects.toThrow('boom');
    expect(limiter.active).toBe(0);
  });
});
