import styled from 'styled-components';

const Wrapper = styled.div`
  .rename-recovery-summary {
    display: grid;
    gap: 0.75rem;
  }

  .rename-recovery-message {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    color: ${(props) => props.theme.colors.text.danger};
    font-size: 0.875rem;
    line-height: 1.45;
  }

  .rename-recovery-list {
    max-height: 240px;
    overflow-y: auto;
    border: 1px solid ${(props) => props.theme.border.border0};
    border-radius: 8px;
  }

  .rename-recovery-item {
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid ${(props) => props.theme.border.border0};
    font-size: 0.8125rem;

    &:last-child {
      border-bottom: none;
    }
  }

  .rename-recovery-item-name {
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
    font-weight: 600;
    word-break: break-all;
  }

  .rename-recovery-error {
    margin-top: 0.25rem;
    color: ${(props) => props.theme.colors.text.muted};
    word-break: break-word;
  }

  .rename-recovery-success {
    color: ${(props) => props.theme.colors.text.green};
    font-size: 0.875rem;
  }

  .rename-recovery-draft-note {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    font-size: 0.8125rem;
    line-height: 1.45;
    color: ${(props) => props.theme.colors.text.muted};
  }
`;

export default Wrapper;
