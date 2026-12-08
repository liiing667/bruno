import React, { useMemo, useState } from 'react';
import Modal from 'components/Modal';
import {
  findOperationNode,
  inspectOperationVariablesAst
} from 'utils/graphql/multiOperation';
import {
  selectGraphqlPreviewOperation,
  updateGraphqlPreviewDraft
} from 'utils/importers/graphql-collection';
import StyledWrapper from './StyledWrapper';

const VariableSummary = ({ inspection }) => {
  if (!inspection) {
    return null;
  }

  return (
    <div className="graphql-import-variable-summary" data-testid="graphql-import-variable-summary">
      <ul className="graphql-import-variable-specs" data-testid="graphql-import-variable-specs">
        {inspection.rows.map((row) => (
          <li
            key={row.name}
            className={`graphql-import-variable-spec graphql-import-variable-spec--${row.status}`}
            data-testid={`graphql-import-preview-variable-${row.name}`}
          >
            <code>${row.name}</code>
            <span className="graphql-import-variable-type">{row.typeText}</span>
            {row.required ? <span className="graphql-import-badge graphql-import-badge--required">required</span> : null}
            {row.hasDefault ? (
              <span className="graphql-import-badge graphql-import-badge--default">
                default {JSON.stringify(row.defaultValue)}
              </span>
            ) : null}
            {!row.used ? <span className="graphql-import-badge graphql-import-badge--unused">unused in query</span> : null}
          </li>
        ))}
      </ul>

      {inspection.errors.map((error) => (
        <div
          key={`${error.code}-${error.variable || error.path}`}
          className="graphql-import-message graphql-import-message--error"
          data-testid="graphql-import-variable-error"
        >
          {error.message}
        </div>
      ))}
      {inspection.warnings.map((warning) => (
        <div
          key={`${warning.code}-${warning.variable || warning.path}`}
          className="graphql-import-message graphql-import-message--warning"
          data-testid="graphql-import-variable-warning"
        >
          {warning.message}
        </div>
      ))}
    </div>
  );
};

const GraphQLImportPreviewModal = ({ preview, onPreviewChange, onCancel, onContinue }) => {
  const [showValidation, setShowValidation] = useState(false);

  const validations = useMemo(() => {
    const result = {};
    preview.operations.forEach((operation) => {
      const node = findOperationNode(preview.document, operation.name);
      result[operation.name] = node
        ? inspectOperationVariablesAst(node, preview.drafts[operation.name] || '')
        : { ok: false, errors: [{ message: 'Operation could not be parsed' }], warnings: [], rows: [] };
    });
    return result;
  }, [preview.operations, preview.document, preview.drafts]);

  const currentInspection = validations[preview.selectedOperationName];
  const hasAnyErrors = preview.operations.some((operation) => !validations[operation.name]?.ok);

  const handleFormatVariables = () => {
    const current = preview.drafts[preview.selectedOperationName] || '';
    try {
      const formatted = JSON.stringify(JSON.parse(current), null, 2);
      onPreviewChange(updateGraphqlPreviewDraft(preview, preview.selectedOperationName, formatted));
    } catch {
      // The inline validation message tells the user what to repair.
    }
  };

  const handleContinue = () => {
    if (preview.parseError) {
      setShowValidation(true);
      return;
    }

    if (hasAnyErrors) {
      setShowValidation(true);
      const firstInvalid = preview.operations.find((operation) => !validations[operation.name]?.ok);
      if (firstInvalid && firstInvalid.name !== preview.selectedOperationName) {
        onPreviewChange(selectGraphqlPreviewOperation(preview, firstInvalid.name));
      }
      return;
    }

    onContinue(preview);
  };

  return (
    <Modal
      size="xl"
      title="Review GraphQL collection import"
      dataTestId="graphql-import-preview-modal"
      confirmText="Continue to location"
      cancelText="Cancel"
      handleConfirm={handleContinue}
      handleCancel={onCancel}
      closeModalFadeTimeout={0}
    >
      <StyledWrapper className="graphql-import-preview">
        <div className="graphql-import-meta">
          <div>
            <span className="graphql-import-meta-label">Collection</span>
            <strong data-testid="graphql-import-preview-name">{preview.name}</strong>
          </div>
          <div>
            <span className="graphql-import-meta-label">Endpoint</span>
            <code data-testid="graphql-import-preview-endpoint">{preview.endpoint || 'Not specified'}</code>
          </div>
        </div>

        {preview.parseError ? (
          <div className="graphql-import-message graphql-import-message--error" data-testid="graphql-import-document-error">
            {preview.parseError}
          </div>
        ) : null}

        <div className="graphql-import-operation-tabs" role="tablist" aria-label="Operations in imported GraphQL document">
          {preview.operations.map((operation) => {
            const isSelected = operation.name === preview.selectedOperationName;
            const hasError = !validations[operation.name]?.ok;
            return (
              <button
                key={operation.name || 'anonymous'}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`graphql-import-operation-tab${isSelected ? ' graphql-import-operation-tab--selected' : ''}${hasError ? ' graphql-import-operation-tab--invalid' : ''}`}
                data-testid={`graphql-import-operation-tab-${operation.name}`}
                onClick={() => {
                  setShowValidation(false);
                  onPreviewChange(selectGraphqlPreviewOperation(preview, operation.name));
                }}
              >
                <span>{operation.name || 'Anonymous operation'}</span>
                <span className="graphql-import-operation-type">{operation.operationType}</span>
                {hasError ? <span className="graphql-import-operation-error-dot" aria-label="Has variable errors">!</span> : null}
              </button>
            );
          })}
        </div>

        <div className="graphql-import-section">
          <div className="graphql-import-section-header">
            <h4>Query document</h4>
            <span>{preview.operations.length} operation{preview.operations.length === 1 ? '' : 's'}</span>
          </div>
          <pre className="graphql-import-document" data-testid="graphql-import-document">{preview.document}</pre>
        </div>

        <div className="graphql-import-section">
          <div className="graphql-import-section-header">
            <h4>Variables for {preview.selectedOperationName || 'selected operation'}</h4>
            <button type="button" className="text-link cursor-pointer" data-testid="graphql-import-format-variables" onClick={handleFormatVariables}>
              Format JSON
            </button>
          </div>
          <textarea
            className="textbox graphql-import-variables-textarea"
            data-testid="graphql-import-variables-input"
            aria-label={`Variables for ${preview.selectedOperationName}`}
            spellCheck={false}
            value={preview.drafts[preview.selectedOperationName] || ''}
            onKeyDown={(event) => event.stopPropagation()}
            onChange={(event) => {
              setShowValidation(false);
              onPreviewChange(updateGraphqlPreviewDraft(preview, preview.selectedOperationName, event.target.value));
            }}
          />
          <VariableSummary inspection={currentInspection} />
          {showValidation && hasAnyErrors ? (
            <div className="graphql-import-message graphql-import-message--error" data-testid="graphql-import-preview-retry-required">
              Fix the marked variable errors, then choose “Continue to location” again.
            </div>
          ) : null}
        </div>
      </StyledWrapper>
    </Modal>
  );
};

export default GraphQLImportPreviewModal;
