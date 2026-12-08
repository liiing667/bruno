import React, { useMemo } from 'react';
import get from 'lodash/get';
import { useDispatch } from 'react-redux';
import { selectRequestGraphqlOperation } from 'providers/ReduxStore/slices/collections';
import {
  findOperationNode,
  inspectOperationVariablesAst,
  parseGraphqlOperations
} from 'utils/graphql/multiOperation';

const GraphQLOperationBar = ({ item, collection, query, variables }) => {
  const dispatch = useDispatch();
  const graphqlBody = item.draft
    ? get(item, 'draft.request.body.graphql', {})
    : get(item, 'request.body.graphql', {});

  const parsedDocument = useMemo(() => parseGraphqlOperations(query), [query]);
  const operations = parsedDocument.ok ? parsedDocument.operations : [];
  const storedOperationName = graphqlBody?.operationName || '';
  const selectedOperationName = operations.some((operation) => operation.name === storedOperationName)
    ? storedOperationName
    : operations.length === 1
      ? operations[0].name
      : storedOperationName || operations[0]?.name || '';

  const selectedOperationNode = useMemo(
    () => findOperationNode(query, selectedOperationName),
    [query, selectedOperationName]
  );
  const inspection = useMemo(
    () => (selectedOperationNode ? inspectOperationVariablesAst(selectedOperationNode, variables) : null),
    [selectedOperationNode, variables]
  );

  if (!operations.length) {
    return null;
  }

  const handleSelectOperation = (operationName) => {
    if (!operationName || operationName === selectedOperationName) {
      return;
    }

    dispatch(
      selectRequestGraphqlOperation({
        itemUid: item.uid,
        collectionUid: collection.uid,
        operationName,
        fromOperationName: selectedOperationName
      })
    );
  };

  return (
    <div className="graphql-operation-bar" data-testid="graphql-operation-bar">
      <div className="graphql-operation-tabs" role="tablist" aria-label="GraphQL operations">
        {operations.map((operation) => {
          const isSelected = operation.name === selectedOperationName;
          return (
            <button
              key={operation.name || `${operation.operationType}-anonymous`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`graphql-operation-tab${isSelected ? ' graphql-operation-tab--selected' : ''}`}
              data-testid={`graphql-operation-tab-${operation.name || 'anonymous'}`}
              onClick={() => handleSelectOperation(operation.name)}
            >
              <span className="graphql-operation-tab-name">{operation.name || 'Anonymous operation'}</span>
              <span className="graphql-operation-tab-type">{operation.operationType}</span>
            </button>
          );
        })}
      </div>

      {inspection && (inspection.errors.length > 0 || inspection.warnings.length > 0 || inspection.rows.length > 0) && (
        <div className="graphql-variable-insights" data-testid="graphql-variable-insights">
          <ul className="graphql-variable-specs" data-testid="graphql-variable-specs" aria-label="Variables for selected operation">
            {inspection.rows.map((row) => (
              <li
                key={row.name}
                className={`graphql-variable-spec graphql-variable-spec--${row.status}`}
                data-testid={`graphql-variable-spec-${row.name}`}
                title={row.message || undefined}
              >
                <code>${row.name}</code>
                <span className="graphql-variable-type">{row.typeText}</span>
                {row.required ? <span className="graphql-variable-badge graphql-variable-badge--required">required</span> : null}
                {row.hasDefault ? (
                  <span className="graphql-variable-badge graphql-variable-badge--default">
                    default {JSON.stringify(row.defaultValue)}
                  </span>
                ) : null}
                {!row.used ? <span className="graphql-variable-badge graphql-variable-badge--unused">unused in query</span> : null}
                {row.status === 'invalid' ? <span className="graphql-variable-issue">{row.message}</span> : null}
              </li>
            ))}
          </ul>

          {inspection.errors.map((error) => (
            <div key={`${error.code}-${error.variable || error.path}`} className="graphql-variable-message graphql-variable-message--error" data-testid="graphql-variable-error">
              {error.message}
            </div>
          ))}
          {inspection.warnings.map((warning) => (
            <div key={`${warning.code}-${warning.variable || warning.path}`} className="graphql-variable-message graphql-variable-message--warning" data-testid="graphql-variable-warning">
              {warning.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default GraphQLOperationBar;
