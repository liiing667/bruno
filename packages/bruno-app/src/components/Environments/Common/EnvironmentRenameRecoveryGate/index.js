import { useEffect, useRef } from 'react';
import { useDispatch } from 'react-redux';
import { listEnvironmentRenameJournals } from 'providers/ReduxStore/slices/collections/actions';

/**
 * Looks for journals left by an interrupted or partially failed parent rename. The modal is owned by
 * the environment list so recovery is offered as soon as the collection's environment editor opens.
 */
const EnvironmentRenameRecoveryGate = ({ collection, onRecoveryAvailable }) => {
  const dispatch = useDispatch();
  const reportedCollectionRef = useRef(null);

  useEffect(() => {
    if (!collection?.uid || !collection?.pathname) {
      return undefined;
    }

    if (reportedCollectionRef.current === collection.uid) {
      return undefined;
    }
    reportedCollectionRef.current = collection.uid;

    let cancelled = false;
    dispatch(listEnvironmentRenameJournals({ collectionUid: collection.uid }))
      .then((journals) => {
        if (cancelled || !Array.isArray(journals) || journals.length === 0) {
          return;
        }

        const unresolvedJournals = journals.filter((journal) => {
          const references = journal.references || journal.migration?.references || [];
          const hasFailure = (journal.migration?.failedCount || 0) > 0
            || references.some((reference) => reference.status === 'failed');
          const hasPending = references.some((reference) => reference.status === 'planned');
          return journal.status !== 'completed' || hasFailure || hasPending;
        });

        const journal = unresolvedJournals[0];
        if (!journal) {
          return;
        }
        const references = journal.references || journal.migration?.references || [];
        const failedReferences = references.filter((reference) => reference.status === 'failed');
        const report = journal.migration || {
          references,
          updatedCount: references.filter((reference) => reference.status === 'updated').length,
          failedCount: failedReferences.length
        };

        onRecoveryAvailable?.({
          ...report,
          journalId: journal.id,
          oldName: journal.oldName,
          newName: journal.newName
        });
      })
      .catch((error) => {
        console.error('Failed to list environment rename recovery journals:', error);
      });

    return () => {
      cancelled = true;
    };
  }, [collection?.uid, collection?.pathname, dispatch, onRecoveryAvailable]);

  return null;
};

export default EnvironmentRenameRecoveryGate;
