import styled from 'styled-components';

const GraphQLImportPreviewStyledWrapper = styled.div`
  display: flex;
  flex-direction: column;
  gap: 14px;

  .graphql-import-meta {
    display: grid;
    grid-template-columns: minmax(180px, 1fr) minmax(220px, 1.4fr);
    gap: 10px 16px;
    padding: 10px 12px;
    border: 1px solid ${(props) => props.theme.border.border0};
    border-radius: ${(props) => props.theme.border.radius.sm};
    background: ${(props) => props.theme.background.surface0};
    font-size: ${(props) => props.theme.font.size.sm};
  }

  .graphql-import-meta > div {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .graphql-import-meta-label {
    color: ${(props) => props.theme.colors.text.muted};
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .graphql-import-meta strong,
  .graphql-import-meta code {
    overflow-wrap: anywhere;
    color: ${(props) => props.theme.text};
  }

  .graphql-import-operation-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .graphql-import-operation-tab {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 6px 11px;
    border: 1px solid ${(props) => props.theme.border.border2};
    border-radius: ${(props) => props.theme.border.radius.sm};
    background: ${(props) => props.theme.modal.body.bg};
    color: ${(props) => props.theme.text};
    font-size: ${(props) => props.theme.font.size.sm};
    cursor: pointer;
  }

  .graphql-import-operation-tab--selected {
    border-color: ${(props) => props.theme.colors.accent};
    color: ${(props) => props.theme.colors.accent};
    font-weight: 600;
    box-shadow: inset 0 -1px 0 ${(props) => props.theme.colors.accent};
  }

  .graphql-import-operation-tab--invalid {
    border-color: ${(props) => props.theme.status.danger.border};
  }

  .graphql-import-operation-type {
    font-size: 10px;
    text-transform: uppercase;
    opacity: 0.65;
    letter-spacing: 0.04em;
  }

  .graphql-import-operation-error-dot {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    border-radius: 999px;
    background: ${(props) => props.theme.status.danger.background};
    color: ${(props) => props.theme.status.danger.text};
    font-weight: 700;
  }

  .graphql-import-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .graphql-import-section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;

    h4 {
      margin: 0;
      font-size: ${(props) => props.theme.font.size.base};
      font-weight: 600;
      color: ${(props) => props.theme.text};
    }

    span {
      color: ${(props) => props.theme.colors.text.muted};
      font-size: ${(props) => props.theme.font.size.xs};
    }
  }

  .graphql-import-document {
    max-height: 190px;
    margin: 0;
    padding: 10px;
    overflow: auto;
    border: 1px solid ${(props) => props.theme.border.border0};
    border-radius: ${(props) => props.theme.border.radius.sm};
    background: ${(props) => props.theme.background.crust};
    color: ${(props) => props.theme.colors.text.subtext0};
    font-family: var(--font-code, monospace);
    font-size: 11px;
    line-height: 1.5;
    white-space: pre;
  }

  .graphql-import-variables-textarea {
    width: 100%;
    min-height: 190px;
    resize: vertical;
    font-family: var(--font-code, monospace);
    font-size: 12px;
    line-height: 1.5;
    tab-size: 2;
  }

  .graphql-import-variable-summary {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 150px;
    overflow: auto;
  }

  .graphql-import-variable-specs {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .graphql-import-variable-spec {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    color: ${(props) => props.theme.colors.text.muted};
    font-size: ${(props) => props.theme.font.size.xs};
  }

  .graphql-import-variable-spec--invalid {
    color: ${(props) => props.theme.status.danger.text};
  }

  .graphql-import-variable-type {
    font-family: var(--font-code, monospace);
  }

  .graphql-import-badge {
    padding: 0 5px;
    border: 1px solid currentColor;
    border-radius: 999px;
    font-size: 10px;
    line-height: 1.5;
  }

  .graphql-import-badge--required {
    color: ${(props) => props.theme.status.danger.text};
  }

  .graphql-import-badge--default {
    color: ${(props) => props.theme.status.info.text};
  }

  .graphql-import-badge--unused {
    color: ${(props) => props.theme.status.warning.text};
  }

  .graphql-import-message {
    padding: 6px 8px;
    border-radius: ${(props) => props.theme.border.radius.sm};
    font-size: ${(props) => props.theme.font.size.xs};
    line-height: 1.4;
  }

  .graphql-import-message--error {
    color: ${(props) => props.theme.status.danger.text};
    background: ${(props) => props.theme.status.danger.background};
  }

  .graphql-import-message--warning {
    color: ${(props) => props.theme.status.warning.text};
    background: ${(props) => props.theme.status.warning.background};
  }
`;

export default GraphQLImportPreviewStyledWrapper;
