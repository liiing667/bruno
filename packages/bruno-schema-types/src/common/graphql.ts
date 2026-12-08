export interface GraphqlBody {
  query?: string | null;
  variables?: string | null;
  /** Explicitly selected operation in a document containing multiple operations. */
  operationName?: string | null;
  /** Per-operation variable drafts keyed by operation name. */
  variableDrafts?: Record<string, string | null> | null;
}
