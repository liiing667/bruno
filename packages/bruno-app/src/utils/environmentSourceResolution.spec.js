import {
  getEnvironmentVariableSourceResolution,
  formatSourceResolutionSummary
} from './environmentSourceResolution';

const row = (overrides = {}) => ({
  uid: overrides.uid || `row-${Math.random()}`,
  name: 'token',
  value: 'value',
  enabled: true,
  secret: false,
  ...overrides
});

const target = { uid: 'env-dev', name: 'dev' };

describe('getEnvironmentVariableSourceResolution', () => {
  it('reports the only own row as the unique source', () => {
    const resolution = getEnvironmentVariableSourceResolution({
      targetEnvironment: target,
      variableName: 'token',
      resolvedVariables: [row({ uid: 'own', value: 'dev-token' })]
    });

    expect(resolution.winner).toMatchObject({ name: 'dev', uid: 'env-dev', secret: false, value: 'dev-token', isOwn: true });
    expect(resolution.candidates).toHaveLength(1);
    expect(resolution.candidates[0].effective).toBe(true);
    expect(resolution.hasCrossKindOverlap).toBe(false);
  });

  it('identifies the inherited secret as the unique winner when an own plain twin remains', () => {
    const inheritedSecret = row({
      uid: 'parent-secret-row',
      value: 'parent-secret',
      secret: true,
      inheritedFrom: { uid: 'env-base', name: 'base' }
    });
    const ownPlain = row({ uid: 'dev-plain-row', value: 'dev-plain' });

    const resolution = getEnvironmentVariableSourceResolution({
      targetEnvironment: target,
      variableName: 'token',
      resolvedVariables: [inheritedSecret, ownPlain]
    });

    expect(resolution.winner).toMatchObject({
      name: 'base',
      uid: 'env-base',
      secret: true,
      value: 'parent-secret',
      isOwn: false
    });
    expect(resolution.uniqueSourceKey).toContain('env-base::secret');
    expect(resolution.candidates.map((candidate) => [candidate.uid, candidate.effective])).toEqual([
      ['parent-secret-row', true],
      ['dev-plain-row', false]
    ]);
    expect(resolution.candidates.find((candidate) => candidate.uid === 'dev-plain-row').reason).toContain('secret twin');
    expect(formatSourceResolutionSummary(resolution)).toContain('Unique effective source: base (secret)');
    expect(formatSourceResolutionSummary(resolution)).toContain('dev (plain variable)');
  });

  it('identifies an own secret as winner over an inherited plain twin', () => {
    const inheritedPlain = row({
      uid: 'parent-plain-row',
      value: 'parent-plain',
      inheritedFrom: { uid: 'env-base', name: 'base' }
    });
    const ownSecret = row({ uid: 'dev-secret-row', value: 'dev-secret', secret: true });

    const resolution = getEnvironmentVariableSourceResolution({
      targetEnvironment: target,
      variableName: 'token',
      resolvedVariables: [inheritedPlain, ownSecret]
    });

    expect(resolution.winner).toMatchObject({ name: 'dev', uid: 'env-dev', secret: true, value: 'dev-secret', isOwn: true });
    expect(resolution.candidates.find((candidate) => candidate.uid === 'parent-plain-row').effective).toBe(false);
  });

  it('lets an enabled plain row win when the secret twin is disabled', () => {
    const disabledSecret = row({ uid: 'disabled-secret', value: 'shh', secret: true, enabled: false });
    const plain = row({ uid: 'enabled-plain', value: 'plain' });

    const resolution = getEnvironmentVariableSourceResolution({
      targetEnvironment: target,
      variableName: 'token',
      resolvedVariables: [disabledSecret, plain]
    });

    expect(resolution.winner.variableUid).toBe('enabled-plain');
    expect(resolution.candidates.find((candidate) => candidate.uid === 'disabled-secret').reason).toContain('Disabled');
  });

  it('returns null for a missing variable or name', () => {
    expect(getEnvironmentVariableSourceResolution({ variableName: 'missing', resolvedVariables: [row()] })).toBeNull();
    expect(getEnvironmentVariableSourceResolution({ variableName: '', resolvedVariables: [row()] })).toBeNull();
  });
});
