import styled from 'styled-components';

const StyledWrapper = styled.div`
  .graphql-operation-bar {
    flex-shrink: 0;
    padding: 6px 10px 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .graphql-operation-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .graphql-operation-tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px;
    border: 1px solid ${(props) => props.theme.border.border2};
    border-radius: ${(props) => props.theme.border.radius.sm};
    background: ${(props) => props.theme.modal.body.bg};
    color: ${(props) => props.theme.text};
    font-size: ${(props) => props.theme.font.size.xs};
    line-height: 1.4;
    cursor: pointer;

    &:hover {
      border-color: ${(props) => props.theme.colors.accent};
    }
  }

  .graphql-operation-tab--selected {
    border-color: ${(props) => props.theme.colors.accent};
    color: ${(props) => props.theme.colors.accent};
    box-shadow: inset 0 -1px 0 ${(props) => props.theme.colors.accent};
    font-weight: 600;
  }

  .graphql-operation-tab-type {
    text-transform: uppercase;
    opacity: 0.65;
    font-size: 10px;
    letter-spacing: 0.04em;
  }

  .graphql-variable-insights {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 118px;
    overflow: auto;
    padding: 6px 8px;
    border: 1px solid ${(props) => props.theme.border.border0};
    border-radius: ${(props) => props.theme.border.radius.sm};
    background: ${(props) => props.theme.background.surface0};
    font-size: ${(props) => props.theme.font.size.xs};
  }

  .graphql-variable-specs {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .graphql-variable-spec {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    color: ${(props) => props.theme.colors.text.muted};
  }

  .graphql-variable-type {
    font-family: var(--font-code, monospace);
    opacity: 0.85;
  }

  .graphql-variable-badge {
    padding: 0 5px;
    border-radius: 999px;
    border: 1px solid currentColor;
    font-size: 10px;
    line-height: 1.5;
  }

  .graphql-variable-badge--required {
    color: ${(props) => props.theme.status.danger.text};
  }

  .graphql-variable-badge--default {
    color: ${(props) => props.theme.status.info.text};
  }

  .graphql-variable-badge--unused {
    color: ${(props) => props.theme.status.warning.text};
  }

  .graphql-variable-spec--invalid {
    color: ${(props) => props.theme.status.danger.text};
  }

  .graphql-variable-message {
    line-height: 1.35;
  }

  .graphql-variable-message--error {
    color: ${(props) => props.theme.status.danger.text};
  }

  .graphql-variable-message--warning {
    color: ${(props) => props.theme.status.warning.text};
  }

  .variables-section {
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
  }

  .variables-header {
    display: flex;
    align-items: center;
    width: 100%;
    padding: 3px 10px;
    cursor: pointer;
    user-select: none;
    font-size: 12px;
    color: ${(props) => props.theme.colors.text.muted};
    gap: 4px;
    flex-shrink: 0;
    background: none;
    border: none;
    outline: none;

    &:hover {
      color: ${(props) => props.theme.text};
    }

    .variables-chevron {
      display: flex;
      align-items: center;
      opacity: 0.6;
    }
  }

  .variables-dragbar {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 10px;
    cursor: row-resize;
    flex-shrink: 0;
    position: relative;

    &::after {
      content: '';
      display: block;
      width: 100%;
      height: 1px;
      border-top: solid 1px ${(props) => props.theme.requestTabPanel.dragbar.border};
    }

    &:hover::after {
      border-top: solid 1px ${(props) => props.theme.requestTabPanel.dragbar.activeBorder};
    }
  }

  div.graphql-query-builder-container {
    height: 100%;
    flex-shrink: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }

  div.query-builder-dragbar {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 10px;
    min-width: 10px;
    cursor: col-resize;
    background: transparent;
    position: relative;
    flex-shrink: 0;

    &::after {
      content: '';
      display: block;
      height: 100%;
      width: 1px;
      border-left: solid 1px ${(props) => props.theme.requestTabPanel.dragbar.border};
    }

    &:hover::after {
      border-left: solid 1px ${(props) => props.theme.requestTabPanel.dragbar.activeBorder};
    }
  }

`;

export default StyledWrapper;
