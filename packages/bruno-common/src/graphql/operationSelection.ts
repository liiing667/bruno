/**
 * Lightweight, dependency-free selection helpers for GraphQL request bodies.
 *
 * The renderer keeps the full multi-operation document and the user's explicit
 * selection in `body.graphql.operationName`. Network preparation runs in the
 * Electron main process and CLI, where this shared helper guarantees that the
 * selected operation name is sent instead of silently omitting it.
 */

const OPERATION_KEYWORD = /\b(?:query|mutation|subscription)\b/g;
const OPERATION_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface GraphqlOperationSelectionInput {
  query?: string | null;
  operationName?: string | null;
  selectedOperationName?: string | null;
}

/**
 * Best-effort extraction of top-level operation names. The renderer uses the
 * full `graphql` parser for UI metadata; this scanner is intentionally small and
 * only used by request preparation.
 */
export const extractGraphqlOperationNames = (query: string | null | undefined): string[] => {
  if (typeof query !== 'string' || query.trim().length === 0) {
    return [];
  }

  const names: string[] = [];
  OPERATION_KEYWORD.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = OPERATION_KEYWORD.exec(query)) !== null) {
    let index = OPERATION_KEYWORD.lastIndex;

    while (index < query.length && /\s/.test(query[index])) {
      index += 1;
    }

    let candidateName = '';
    if (OPERATION_NAME.test(query.slice(index, index + 1)) || /[A-Za-z_]/.test(query[index] || '')) {
      const start = index;
      while (index < query.length && /[A-Za-z0-9_]/.test(query[index])) {
        index += 1;
      }
      candidateName = query.slice(start, index);
    }

    // Skip ordinary selection fields named `query`, `mutation` or `subscription`.
    if (candidateName === 'query' || candidateName === 'mutation' || candidateName === 'subscription') {
      candidateName = '';
    }

    let parenthesisDepth = 0;
    let foundSignatureBrace = false;

    for (; index < query.length; index += 1) {
      const char = query[index];
      if (char === '(') {
        parenthesisDepth += 1;
      } else if (char === ')') {
        parenthesisDepth = Math.max(0, parenthesisDepth - 1);
      } else if (char === '{' && parenthesisDepth === 0) {
        foundSignatureBrace = true;
        break;
      } else if (char === '}' && parenthesisDepth === 0) {
        break;
      }
    }

    if (foundSignatureBrace && candidateName && OPERATION_NAME.test(candidateName)) {
      names.push(candidateName);
    }
  }

  return [...new Set(names)];
};

/**
 * Resolve the operation name that should be included in the GraphQL HTTP payload.
 * Explicit persisted selection always wins. Legacy single-operation requests
 * without a selection keep their original wire payload (no operationName).
 * Multi-operation documents without a persisted selection deterministically use
 * the first parsed operation so the server receives a valid request.
 */
export const resolveGraphqlOperationName = (
  graphqlBody: GraphqlOperationSelectionInput | null | undefined
): string | undefined => {
  const explicit = graphqlBody?.operationName || graphqlBody?.selectedOperationName;
  if (explicit && typeof explicit === 'string') {
    return explicit;
  }

  const operationNames = extractGraphqlOperationNames(graphqlBody?.query);
  if (operationNames.length > 1) {
    return operationNames[0];
  }

  return undefined;
};
