const { ArchiveOwnership } = require('./ownership');

describe('runner archive ownership generations', () => {
  let ownership;

  beforeEach(() => {
    ownership = new ArchiveOwnership();
  });

  it('treats a collection with no run as generation 0', () => {
    expect(ownership.isCurrent(ownership.lease('col-1'))).toBe(true);
    expect(ownership.lease('col-1').generation).toBe(0);
  });

  it('issues a fresh lease per run and keeps the run current', () => {
    const firstRun = ownership.beginRun('col-1');
    const secondRun = ownership.beginRun('col-1');

    expect(firstRun.generation).toBe(1);
    expect(secondRun.generation).toBe(2);
    expect(ownership.isCurrent(secondRun)).toBe(true);
  });

  it('invalidates leases from a previous run when a replacement run starts', () => {
    const oldRun = ownership.beginRun('col-1');
    const newRun = ownership.beginRun('col-1');

    expect(ownership.isCurrent(oldRun)).toBe(false);
    expect(ownership.isCurrent(newRun)).toBe(true);
  });

  it('revokes a collection on clear so in-flight saves fence out', () => {
    const inFlight = ownership.lease('col-1');
    ownership.revokeCollection('col-1');

    expect(ownership.isCurrent(inFlight)).toBe(false);
    expect(ownership.isCurrent(ownership.lease('col-1'))).toBe(true);
  });

  it('isolates collections from each other', () => {
    const colOne = ownership.beginRun('col-1');
    ownership.revokeCollection('col-2');

    expect(ownership.isCurrent(colOne)).toBe(true);
    expect(ownership.isCurrent(ownership.lease('col-2'))).toBe(true);
  });

  it('revokes every collection together on clearAll', () => {
    const colOne = ownership.beginRun('col-1');
    const colTwo = ownership.beginRun('col-2');

    ownership.revokeAll();

    expect(ownership.isCurrent(colOne)).toBe(false);
    expect(ownership.isCurrent(colTwo)).toBe(false);
    expect(ownership.isCurrent(ownership.lease('col-1'))).toBe(true);
    expect(ownership.isCurrent(ownership.lease('col-2'))).toBe(true);
  });

  it('rejects malformed leases', () => {
    expect(ownership.isCurrent(null)).toBe(false);
    expect(ownership.isCurrent(undefined)).toBe(false);
    expect(ownership.isCurrent({})).toBe(false);
    expect(ownership.isCurrent({ collectionUid: '', generation: 0, globalGeneration: 0 })).toBe(false);
  });
});
