import styled from 'styled-components';

const StyledWrapper = styled.div`
  margin: 8px 12px;
  border: 1px solid var(--border-color, #e2e8f0);
  border-radius: 6px;
  background: var(--bg-color-subtle, #f8fafc);
  font-size: 12px;

  .summary-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border-color, #e2e8f0);
    flex-wrap: wrap;
  }

  .summary-title {
    font-weight: 600;
  }

  .summary-counts {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .count-pill {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
  }

  .count-completed {
    background: #dcfce7;
    color: #166534;
  }

  .count-failed {
    background: #fee2e2;
    color: #991b1b;
  }

  .count-aborted {
    background: #e0e7ff;
    color: #3730a3;
  }

  .count-unverified {
    background: #fef3c7;
    color: #92400e;
  }

  .count-pending {
    background: #e2e8f0;
    color: #334155;
  }

  .calls-table {
    max-height: 260px;
    overflow-y: auto;
  }

  .calls-row {
    display: grid;
    grid-template-columns: 32px 110px 64px 1fr 160px 72px 1.2fr;
    gap: 8px;
    padding: 6px 12px;
    align-items: center;
  }

  .calls-row--head {
    font-weight: 600;
    color: var(--color-text-muted, #64748b);
    border-bottom: 1px solid var(--border-color, #e2e8f0);
    position: sticky;
    top: 0;
    background: var(--bg-color-subtle, #f8fafc);
  }

  .calls-row:not(.calls-row--head):nth-child(even) {
    background: rgba(148, 163, 184, 0.08);
  }

  .call-url {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono, monospace);
  }

  .call-status {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 4px;
    font-weight: 600;
    white-space: nowrap;
  }

  .call-status--completed {
    background: #dcfce7;
    color: #166534;
  }

  .call-status--failed {
    background: #fee2e2;
    color: #991b1b;
  }

  .call-status--aborted {
    background: #e0e7ff;
    color: #3730a3;
  }

  .call-status--unverified {
    background: #fef3c7;
    color: #92400e;
  }

  .call-status--queued,
  .call-status--inflight {
    background: #e2e8f0;
    color: #334155;
  }

  .call-detail {
    color: var(--color-text-muted, #64748b);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .unverified-note {
    padding: 8px 12px;
    border-top: 1px solid var(--border-color, #e2e8f0);
    background: #fffbeb;
    color: #92400e;
  }
`;

export default StyledWrapper;
