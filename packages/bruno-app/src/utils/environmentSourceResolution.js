/**
 * Explains the effective source of an environment variable when inherited and own rows share a name.
 *
 * The editor intentionally keeps cross-secret-type twins (for example an inherited secret and an own
 * plain row). Request interpolation and the variable popup resolve one winner using the same rule as
 * `resolveEnabledVariable`: enabled secret rows win over plain rows, and the last matching enabled
 * row wins within a kind. This helper makes that otherwise implicit choice reviewable.
 */

const sourceLabelForRow = (row, targetEnvironment) => {
  if (row?.inheritedFrom?.name) {
    return row.inheritedFrom.name;
  }
  return targetEnvironment?.name || 'Current environment';
};

const sourceUidForRow = (row, targetEnvironment) => {
  if (row?.inheritedFrom?.uid) {
    return row.inheritedFrom.uid;
  }
  return targetEnvironment?.uid || null;
};

const kindLabel = (row) => (row?.secret ? 'Secret' : 'Plain variable');

const selectWinner = (rows) => {
  const enabledRows = (rows || []).filter((row) => row && row.name && row.enabled !== false);
  const secrets = enabledRows.filter((row) => row.secret);
  if (secrets.length > 0) {
    return secrets[secrets.length - 1];
  }
  return enabledRows[enabledRows.length - 1] || null;
};

const describeReason = ({ candidate, winner, candidates }) => {
  if (candidate === winner) {
    if (candidates.filter((row) => row.secret).length > 0 && candidates.some((row) => !row.secret)) {
      return winner.secret
        ? 'Secret precedence: the enabled secret is the unique value sent to requests.'
        : 'The enabled plain row is the unique effective source.';
    }

    const sameNameCount = candidates.filter((row) => row.name === winner.name).length;
    if (sameNameCount > 1) {
      return 'Later enabled row in the merged environment order wins.';
    }
    return 'Only enabled row for this variable name.';
  }

  if (candidate.enabled === false) {
    return 'Disabled row; it does not participate in resolution.';
  }

  if (winner?.secret && !candidate.secret) {
    return 'Retained for review, but the secret twin takes precedence at request time.';
  }

  if (!winner?.secret && candidate.secret) {
    return 'A later enabled secret of the same name takes precedence.';
  }

  return 'An earlier or lower-precedence row of the same name is shadowed.';
};

/**
 * @param {Object} params
 * @param {Array} params.resolvedVariables - `resolveEnvironmentInheritance(..., { merge: true }).variables`
 * @param {string} params.variableName
 * @param {Object} params.targetEnvironment - The environment being edited/selected.
 * @returns {Object|null}
 */
export const getEnvironmentVariableSourceResolution = ({ resolvedVariables = [], variableName, targetEnvironment = null } = {}) => {
  if (!variableName) {
    return null;
  }

  const candidates = resolvedVariables
    .filter((row) => row?.name === variableName)
    .map((row) => ({
      ...row,
      sourceName: sourceLabelForRow(row, targetEnvironment),
      sourceUid: sourceUidForRow(row, targetEnvironment),
      sourceKind: kindLabel(row),
      isOwn: !row.inheritedFrom
    }));

  if (candidates.length === 0) {
    return null;
  }

  const winner = selectWinner(candidates);
  const resolvedCandidates = candidates.map((candidate) => ({
    ...candidate,
    effective: candidate === winner,
    reason: describeReason({ candidate, winner, candidates })
  }));

  const hasCrossKindOverlap = candidates.some((row) => row.secret) && candidates.some((row) => !row.secret);
  const winnerSource = winner ? {
    variableUid: winner.uid || null,
    name: sourceLabelForRow(winner, targetEnvironment),
    uid: sourceUidForRow(winner, targetEnvironment),
    secret: !!winner.secret,
    kind: kindLabel(winner),
    isOwn: !winner.inheritedFrom,
    inheritedFrom: winner.inheritedFrom || null,
    value: winner.value
  } : null;

  return {
    variableName,
    winner: winnerSource,
    candidates: resolvedCandidates,
    hasCrossKindOverlap,
    hasMultipleSources: candidates.length > 1,
    uniqueSourceKey: winnerSource ? `${winnerSource.uid || winnerSource.name}::${winnerSource.secret ? 'secret' : 'plain'}::${winner.uid || ''}` : null,
    explanation: winnerSource
      ? `Unique effective source: ${winnerSource.name} (${winnerSource.kind.toLowerCase()}).`
      : 'No enabled row resolves this variable.'
  };
};

export const formatSourceResolutionSummary = (resolution) => {
  if (!resolution?.winner) {
    return 'No enabled source for this variable.';
  }

  const alternatives = resolution.candidates.filter((candidate) => !candidate.effective);
  if (alternatives.length === 0) {
    return resolution.explanation;
  }

  const alternativeText = alternatives
    .map((candidate) => `${candidate.sourceName} (${candidate.sourceKind.toLowerCase()}${candidate.enabled === false ? ', disabled' : ''})`)
    .join(', ');

  return `${resolution.explanation} Other retained rows: ${alternativeText}.`;
};
