import React, { useCallback, useEffect, useState } from 'react';
import { IconAlertTriangle, IconArrowRight, IconInfoCircle, IconLoader2 } from '@tabler/icons';
import toast from 'react-hot-toast';
import Portal from 'components/Portal/index';
import Modal from 'components/Modal/index';
import { useDispatch } from 'react-redux';
import { planEnvironmentRename, renameEnvironment } from 'providers/ReduxStore/slices/collections/actions';
import StyledWrapper from './StyledWrapper';

const EnvironmentRenameImpactModal = ({
  collection,
  environment,
  newName,
  onClose,
  onPartialFailure
}) => {
  const dispatch = useDispatch();
  const [plan, setPlan] = useState(null);
  const [loadingPlan, setLoadingPlan] = useState(true);
  const [planError, setPlanError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadPlan = useCallback(() => {
    let cancelled = false;
    setLoadingPlan(true);
    setPlanError('');

    dispatch(planEnvironmentRename({
      collectionUid: collection.uid,
      oldName: environment.name,
      newName
    }))
      .then((nextPlan) => {
        if (!cancelled) {
          setPlan(nextPlan);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setPlanError(error?.message || 'Unable to inspect dependent environments.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingPlan(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [dispatch, collection.uid, environment.name, newName]);

  useEffect(() => loadPlan(), [loadPlan]);

  const handleConfirm = async () => {
    if (loadingPlan || planError || submitting) {
      return;
    }

    setSubmitting(true);
    try {
      const result = await dispatch(renameEnvironment(newName, environment.uid, collection.uid));
      if (result?.status === 'partial' || result?.migration?.failedCount > 0) {
        onPartialFailure?.({
          ...(result.migration || {}),
          journalId: result.journalId || null,
          oldName: plan?.oldName || environment.name,
          newName: plan?.newName || newName
        });
        onClose();
        return;
      }

      toast.success('Environment renamed and inherited references migrated');
      onClose();
    } catch (error) {
      setSubmitting(false);
      toast.error(error?.message || 'An error occurred while renaming the environment');
    }
  };

  const referenceCount = plan?.summary?.referenceCount ?? plan?.references?.length ?? 0;
  const unreadableCount = plan?.summary?.unreadableCount ?? plan?.unreadable?.length ?? 0;

  return (
    <Portal>
      <StyledWrapper>
        <Modal
          size="md"
          dataTestId="env-rename-impact-modal"
          title="Review environment rename impact"
          confirmText={submitting ? 'Renaming…' : 'Rename and migrate references'}
          cancelText="Cancel"
          handleConfirm={handleConfirm}
          handleCancel={onClose}
          confirmDisabled={loadingPlan || Boolean(planError) || submitting}
          disableCloseOnOutsideClick={submitting}
        >
          <div className="rename-impact-summary" data-testid="env-rename-impact-content">
            <div className="rename-impact-path" data-testid="env-rename-impact-name-change">
              <span className="rename-name-old" data-testid="env-rename-impact-old-name">{plan?.oldName || environment.name}</span>
              <IconArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
              <span className="rename-name-new" data-testid="env-rename-impact-new-name">{plan?.newName || newName}</span>
            </div>

            {loadingPlan && (
              <div className="rename-impact-note" data-testid="env-rename-impact-loading">
                <IconLoader2 size={16} className="animate-spin" />
                Checking environments that inherit from this name…
              </div>
            )}

            {planError && (
              <div className="rename-impact-error" data-testid="env-rename-impact-plan-error">
                <div>{planError}</div>
                <button type="button" className="btn-action mt-2" onClick={loadPlan} data-testid="env-rename-impact-retry-plan">
                  Retry impact scan
                </button>
              </div>
            )}

            {!loadingPlan && !planError && plan && (
              <>
                <div className="rename-impact-note" data-testid="env-rename-impact-dependency-count">
                  <IconInfoCircle size={16} strokeWidth={1.75} />
                  <span>
                    {referenceCount === 0
                      ? 'No environment file has an exact extends reference to this name. Only the environment file name will change.'
                      : `${referenceCount} dependent environment ${referenceCount === 1 ? 'reference' : 'references'} will be updated from "${plan.oldName}" to "${plan.newName}".`}
                  </span>
                </div>

                {referenceCount > 0 && (
                  <div className="rename-impact-list" data-testid="env-rename-impact-references">
                    {plan.references.map((reference) => (
                      <div
                        key={reference.id || reference.filePath}
                        className="rename-impact-reference"
                        data-testid={`env-rename-impact-reference-${reference.environmentName}`}
                      >
                        <span className="rename-reference-name">{reference.environmentName}</span>
                        <span className="rename-reference-change">
                          extends: {reference.currentReference} → {reference.nextReference}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {referenceCount === 0 && (
                  <div data-testid="env-rename-impact-no-dependencies" className="rename-impact-note">
                    No dependent references found.
                  </div>
                )}

                {unreadableCount > 0 && (
                  <div className="rename-impact-note rename-impact-warning" data-testid="env-rename-impact-unreadable">
                    <IconAlertTriangle size={16} strokeWidth={1.75} />
                    <span>
                      {unreadableCount} environment file(s) could not be parsed and were not claimed by the exact-reference migration.
                      Existing cycle and missing-parent diagnostics remain available after reopening.
                    </span>
                  </div>
                )}

                <div className="rename-impact-note" data-testid="env-rename-impact-explanation">
                  <IconInfoCircle size={16} strokeWidth={1.75} />
                  <span>
                    Values, secret flags, source environments and precedence are unchanged. Only exact `extends`
                    references are migrated; differently-cased or cyclic references keep their current diagnostics.
                  </span>
                </div>

                <div className="rename-impact-note" data-testid="env-rename-impact-draft-protection">
                  <IconInfoCircle size={16} strokeWidth={1.75} />
                  <span>
                    Unsaved editor drafts stay in the editor. The migration rewrites parent references only and does
                    not replace in-progress variable rows.
                  </span>
                </div>
              </>
            )}
          </div>
        </Modal>
      </StyledWrapper>
    </Portal>
  );
};

export default EnvironmentRenameImpactModal;
