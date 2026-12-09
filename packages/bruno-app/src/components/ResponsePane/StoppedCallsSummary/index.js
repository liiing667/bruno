import React, { useMemo } from 'react';
import StyledWrapper from './StyledWrapper';

const STATUS_META = {
  completed: { label: 'Completed', className: 'call-status--completed' },
  failed: { label: 'Failed', className: 'call-status--failed' },
  aborted: { label: 'Aborted before send', className: 'call-status--aborted' },
  unverified: { label: 'Effect unknown — verify', className: 'call-status--unverified' },
  queued: { label: 'Queued', className: 'call-status--queued' },
  'in-flight': { label: 'In flight', className: 'call-status--inflight' }
};

const formatDuration = (entry) => {
  if (!entry.completedAt) {
    return '—';
  }
  return `${entry.completedAt - entry.startedAt} ms`;
};

/**
 * Itemised audit of every scripted external call (bru.sendRequest /
 * bru.runRequest) at the moment Stop was pressed.
 *
 * "unverified" means the bytes were already sent when the abort landed, so the
 * server-side effect is unknown — the UI must never imply it was rolled back.
 */
const StoppedCallsSummary = ({ summary }) => {
  const calls = summary?.calls || [];

  const counts = useMemo(() => {
    return calls.reduce(
      (acc, call) => {
        acc[call.status] = (acc[call.status] || 0) + 1;
        return acc;
      },
      { completed: 0, failed: 0, aborted: 0, unverified: 0, queued: 0, 'in-flight': 0 }
    );
  }, [calls]);

  if (!calls.length) {
    return null;
  }

  return (
    <StyledWrapper className="stopped-calls-summary" data-testid="stopped-calls-summary">
      <div className="summary-header">
        <span className="summary-title">Stopped — external call audit</span>
        <span className="summary-counts" data-testid="stopped-calls-counts">
          {counts.completed > 0 ? <span className="count-pill count-completed">{counts.completed} completed</span> : null}
          {counts.failed > 0 ? <span className="count-pill count-failed">{counts.failed} failed</span> : null}
          {counts.aborted > 0 ? <span className="count-pill count-aborted">{counts.aborted} aborted before send</span> : null}
          {counts.unverified > 0 ? (
            <span className="count-pill count-unverified">{counts.unverified} effect unknown</span>
          ) : null}
          {(counts.queued > 0 || counts['in-flight'] > 0) ? (
            <span className="count-pill count-pending">{counts.queued + counts['in-flight']} pending</span>
          ) : null}
        </span>
      </div>
      <div className="calls-table" role="table">
        <div className="calls-row calls-row--head" role="row">
          <span role="columnheader">#</span>
          <span role="columnheader">Source</span>
          <span role="columnheader">Method</span>
          <span role="columnheader">URL</span>
          <span role="columnheader">Status</span>
          <span role="columnheader">Duration</span>
          <span role="columnheader">Detail</span>
        </div>
        {calls.map((call, index) => {
          const meta = STATUS_META[call.status] || { label: call.status, className: '' };
          return (
            <div className="calls-row" role="row" key={call.id || index} data-testid={`stopped-call-row-${index}`}>
              <span role="cell">{index + 1}</span>
              <span role="cell">{call.source === 'runRequest' ? 'bru.runRequest' : 'bru.sendRequest'}</span>
              <span role="cell">{call.method}</span>
              <span role="cell" className="call-url" title={call.url || ''}>
                {call.url || '—'}
              </span>
              <span role="cell">
                <span className={`call-status ${meta.className}`} data-testid={`stopped-call-status-${index}`}>
                  {meta.label}
                </span>
              </span>
              <span role="cell">{formatDuration(call)}</span>
              <span role="cell" className="call-detail">
                {call.response?.statusCode ? `HTTP ${call.response.statusCode}` : ''}
                {call.error?.message || ''}
              </span>
            </div>
          );
        })}
      </div>
      {counts.unverified > 0 ? (
        <div className="unverified-note" data-testid="stopped-calls-unverified-note">
          {counts.unverified} request{counts.unverified === 1 ? ' was' : 's were'} already sent when execution
          stopped. Their server-side effect could not be determined and was not automatically reversed.
        </div>
      ) : null}
    </StyledWrapper>
  );
};

export default StoppedCallsSummary;
