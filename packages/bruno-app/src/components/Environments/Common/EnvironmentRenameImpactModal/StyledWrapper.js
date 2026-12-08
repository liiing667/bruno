import styled from 'styled-components';

const Wrapper = styled.div`
  .rename-impact-summary {
    display: grid;
    gap: 0.75rem;
  }

  .rename-impact-path {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
    font-size: 0.875rem;
  }

  .rename-name-old,
  .rename-name-new {
    padding: 0.125rem 0.5rem;
    border-radius: 6px;
    font-weight: 600;
    word-break: break-all;
  }

  .rename-name-old {
    background: ${(props) => props.theme.colors?.background?.secondary || 'rgba(127, 127, 127, 0.14)'};
    color: ${(props) => props.theme.text};
    text-decoration: line-through;
  }

  .rename-name-new {
    background: ${(props) => props.theme.colors?.accentSoft || 'rgba(59, 130, 246, 0.12)'};
    color: ${(props) => props.theme.colors.accent};
  }

  .rename-impact-list {
    max-height: 260px;
    overflow-y: auto;
    border: 1px solid ${(props) => props.theme.border.border0};
    border-radius: 8px;
  }

  .rename-impact-reference {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid ${(props) => props.theme.border.border0};
    font-size: 0.8125rem;

    &:last-child {
      border-bottom: none;
    }
  }

  .rename-reference-name {
    font-weight: 600;
    word-break: break-all;
  }

  .rename-reference-change {
    flex-shrink: 0;
    color: ${(props) => props.theme.colors.text.muted};
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.75rem;
  }

  .rename-impact-note {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    font-size: 0.8125rem;
    line-height: 1.45;
    color: ${(props) => props.theme.colors.text.muted};
  }

  .rename-impact-warning {
    color: ${(props) => props.theme.colors.text.warning || '#b45309'};
  }

  .rename-impact-error {
    color: ${(props) => props.theme.colors.text.danger};
    font-size: 0.8125rem;
  }
`;

export default Wrapper;
