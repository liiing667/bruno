import React, { useState } from 'react';
import { IconAlertTriangle, IconRefresh } from '@tabler/icons';
import toast from 'react-hot-toast';
import Portal from 'components/Portal/index';
import Modal from 'components/Modal/index';
import { useDispatch } from 'react-redux';
import { recoverEnvironmentRenameMigration } from 'providers/ReduxStore/slices/collections/actions';
import StyledWrapper from './StyledWrapper';

const failedReferences = (report) =>
  (report?.references || []).filter((reference) => reference.status === 'failed');

const EnvironmentRenameRecoveryModal = ({ collection, report: initialReport, journalId, onClose, onRecovered }) => {
  const dispatch = useDispatch();
  const [report, setReport] = useState(initialReport);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState('');

  const failures = failedReferences(report);
  const hasJournal = Boolean(journalId || report?.journalId);

  const handleRetry = async () => {
    const activeJournalId = journalId || report?.journalId;
    if (!activeJournalId) {
      setRetryError('The recovery journal is missing. Reopen the collection and run the rename impact scan again.');
      return;
    }

    setRetrying(true);
    setRetryError('');
    try {
      const nextReport = await dispatch(recoverEnvironmentRenameMigration({
        collectionUid: collection.uid,
        journalId: activeJournalId
      }));

      if (nextReport?.failedCount > 0) {
        setReport(nextReport);
        toast.error('Some references still could not be updated');
        return;
      }

      toast.success('All dependent environment references are migrated');
      onRecovered?.(nextReport);
      onClose();
    } catch (error) {
      setRetryError(error?.message || 'Recovery failed. Check file permissions and try again.');
    } finally {
      setRetrying(false);
    }
  };

  return (
    <Portal>
      <StyledWrapper>
        <Modal
          size="md"
          dataTestId="env-rename-recovery-modal"
          title="Rename migration needs recovery"
          confirmText={retrying ? 'Retrying…' : 'Retry failed references'}
          cancelText="Close"
          handleConfirm={handleRetry}
          handleCancel={onClose}
          confirmDisabled={retrying || !hasJournal}
          confirmButtonColor="danger"
        >
          <div className="rename-recovery-summary" data-testid="env-rename-recovery-content">
            <div className="rename-recovery-message" data-testid="env-rename-recovery-message">
              <IconAlertTriangle size={18} strokeWidth={1.75} />
              <span>
                The parent environment was renamed, but {failures.length > 0 ? `${failures.length} child reference update(s)` : 'the remaining reference migration'}
                {' '}did not complete. The successful updates are already saved; retry resumes only the references that still point to the old name.
              </span>
            </div>

            {failures.length > 0 && (
              <div className="rename-recovery-list" data-testid="env-rename-recovery-failures">
                {failures.map((reference) => (
                  <div
                    key={reference.id || reference.filePath}
                    className="rename-recovery-item"
                    data-testid={`env-rename-recovery-failure-${reference.environmentName}`}
                  >
                    <div className="rename-recovery-item-name">
                      <span>{reference.environmentName}</span>
                      <span>{reference.fileName}</span>
                    </div>
                    <div className="rename-recovery-error">
                      {reference.error?.message || 'Write failed'}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {retryError && (
              <div className="rename-recovery-message" data-testid="env-rename-recovery-retry-error">
                <IconAlertTriangle size={16} />
                <span>{retryError}</span>
              </div>
            )}

            <div className="rename-recovery-draft-note" data-testid="env-rename-recovery-draft-note">
              <IconRefresh size={16} strokeWidth={1.75} />
              <span>
                Unsaved variable drafts are not part of the reference rewrite and remain available after recovery.
                Reopen the collection if the editor state needs a fresh file reload.
              </span>
            </div>
          </div>
        </Modal>
      </StyledWrapper>
    </Portal>
  );
};

export default EnvironmentRenameRecoveryModal;
