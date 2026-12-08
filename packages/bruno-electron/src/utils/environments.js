const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseEnvironment, stringifyEnvironment } = require('@usebruno/filestore');
const { writeFile, withFileLock } = require('./filesystem');

const RENAME_JOURNAL_DIRECTORY = path.join('.bruno', 'environment-rename-journals');

const environmentExtension = (format) => `.${format}`;

const renameJournalPath = (collectionPathname, journalId) =>
  path.join(collectionPathname, RENAME_JOURNAL_DIRECTORY, `${journalId}.json`);

const createRenameJournalId = () =>
  `env-rename-${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;

const readJsonFile = async (filePath) => {
  const content = await fs.promises.readFile(filePath, 'utf8');
  return JSON.parse(content);
};

const writeJsonFileAtomic = async (filePath, value) => {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(temporaryPath, JSON.stringify(value, null, 2), 'utf8');
  await fs.promises.rename(temporaryPath, filePath);
};

const removeRenameJournal = async (collectionPathname, journalId) => {
  if (!journalId) {
    return;
  }

  const filePath = renameJournalPath(collectionPathname, journalId);
  await fs.promises.rm(filePath, { force: true });
  await fs.promises.rm(path.dirname(filePath), { recursive: true, force: true }).catch(() => {});
};

/**
 * Read-only scan for exact `extends: oldName` references. Unreadable files are reported separately
 * so a broken sibling cannot make the pre-rename impact plan disappear.
 */
const planEnvironmentRenameReferences = async ({ environmentsDirPath, format, oldName, newName, journalId = null }) => {
  const extension = environmentExtension(format);
  const plan = {
    id: journalId,
    format,
    oldName,
    newName,
    environmentsDirPath,
    generatedAt: new Date().toISOString(),
    references: [],
    unreadable: [],
    summary: {
      referenceCount: 0,
      unreadableCount: 0
    }
  };

  if (!fs.existsSync(environmentsDirPath)) {
    return plan;
  }

  const entries = await fs.promises.readdir(environmentsDirPath, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(extension)) {
      continue;
    }

    const filePath = path.join(environmentsDirPath, entry.name);
    const environmentName = entry.name.slice(0, -extension.length);

    // The renamed environment itself is moved by the IPC rename handler.
    if (environmentName === oldName || environmentName === newName) {
      continue;
    }

    let content;
    try {
      content = await fs.promises.readFile(filePath, 'utf8');
    } catch (error) {
      plan.unreadable.push({
        fileName: entry.name,
        filePath,
        phase: 'read',
        code: error.code || null,
        message: error.message
      });
      continue;
    }

    let environment;
    try {
      environment = parseEnvironment(content, { format });
    } catch (error) {
      plan.unreadable.push({
        fileName: entry.name,
        filePath,
        phase: 'parse',
        code: error.code || null,
        message: error.message
      });
      continue;
    }

    if (environment.extends === oldName) {
      plan.references.push({
        id: `${journalId || 'plan'}-${plan.references.length}`,
        fileName: entry.name,
        filePath,
        environmentName,
        currentReference: oldName,
        nextReference: newName,
        status: 'planned',
        error: null,
        updatedAt: null
      });
    }
  }

  plan.summary.referenceCount = plan.references.length;
  plan.summary.unreadableCount = plan.unreadable.length;
  return plan;
};

const persistRenameJournalResult = async (collectionPathname, journal, report, status) => {
  if (!journal?.id || !collectionPathname) {
    return;
  }

  journal.status = status || (report.failedCount > 0 ? 'partial' : 'completed');
  journal.updatedAt = new Date().toISOString();
  journal.migration = {
    updatedCount: report.updatedCount,
    failedCount: report.failedCount,
    unchangedCount: report.unchangedCount,
    references: report.references
  };
  await writeJsonFileAtomic(renameJournalPath(collectionPathname, journal.id), journal);
};

/**
 * Rewrites exact `extends` references from oldName to newName. Every candidate is attempted even
 * after one write fails, and the returned report lets callers surface partial success instead of
 * logging the error and resolving the rename as fully successful.
 */
const migrateEnvironmentRenameReferences = async ({
  environmentsDirPath,
  format,
  oldName,
  newName,
  plan: suppliedPlan = null,
  journal = null,
  collectionPathname = null
}) => {
  const plan = suppliedPlan || await planEnvironmentRenameReferences({ environmentsDirPath, format, oldName, newName });
  const references = [];

  for (const plannedReference of plan.references) {
    const result = { ...plannedReference };

    try {
      await withFileLock(result.filePath, async () => {
        const content = await fs.promises.readFile(result.filePath, 'utf8');
        const environment = parseEnvironment(content, { format });

        if (environment.extends !== oldName) {
          result.status = environment.extends === newName ? 'updated' : 'unchanged';
          result.currentReference = environment.extends;
          result.updatedAt = result.updatedAt || new Date().toISOString();
          return;
        }

        environment.extends = newName;
        environment.name = path.basename(result.filePath, environmentExtension(format));
        await writeFile(result.filePath, stringifyEnvironment(environment, { format }));

        result.status = 'updated';
        result.currentReference = newName;
        result.error = null;
        result.updatedAt = new Date().toISOString();
      });
    } catch (error) {
      result.status = 'failed';
      result.error = {
        code: error.code || null,
        message: error.message || String(error)
      };
      console.error(`Failed to update the extends reference in ${result.fileName}:`, error);
    }

    references.push(result);

    if (journal?.id && collectionPathname) {
      journal.references = references;
      journal.updatedAt = new Date().toISOString();
      await writeJsonFileAtomic(renameJournalPath(collectionPathname, journal.id), journal).catch((journalError) => {
        console.error('Failed to persist environment rename journal:', journalError);
      });
    }
  }

  const report = {
    ...plan,
    references,
    updatedCount: references.filter((reference) => reference.status === 'updated').length,
    failedCount: references.filter((reference) => reference.status === 'failed').length,
    unchangedCount: references.filter((reference) => reference.status === 'unchanged' || reference.status === 'planned').length
  };

  if (journal?.id && collectionPathname) {
    await persistRenameJournalResult(collectionPathname, journal, report).catch((error) => {
      console.error('Failed to update environment rename journal:', error);
    });
  }

  return report;
};

const renameEnvironmentExtendsReferences = (options) => migrateEnvironmentRenameReferences(options);

const createEnvironmentRenameJournal = async ({ collectionPathname, format, oldName, newName }) => {
  const id = createRenameJournalId();
  const environmentsDirPath = path.join(collectionPathname, 'environments');
  const plan = await planEnvironmentRenameReferences({ environmentsDirPath, format, oldName, newName, journalId: id });
  const journal = {
    schemaVersion: 1,
    kind: 'environment-rename',
    id,
    collectionPathname,
    format,
    oldName,
    newName,
    status: 'parent-renaming',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    parent: {
      oldPath: path.join(environmentsDirPath, `${oldName}.${format}`),
      newPath: path.join(environmentsDirPath, `${newName}.${format}`),
      moved: false
    },
    plan,
    references: plan.references,
    unreadable: plan.unreadable,
    error: null
  };

  await writeJsonFileAtomic(renameJournalPath(collectionPathname, id), journal);
  return journal;
};

const updateEnvironmentRenameJournal = async (collectionPathname, journal, patch = {}) => {
  if (!journal?.id) {
    return journal;
  }

  const nextJournal = {
    ...journal,
    ...patch,
    updatedAt: new Date().toISOString()
  };
  await writeJsonFileAtomic(renameJournalPath(collectionPathname, journal.id), nextJournal);
  return nextJournal;
};

const listEnvironmentRenameJournals = async (collectionPathname) => {
  const journalDirectory = path.join(collectionPathname, RENAME_JOURNAL_DIRECTORY);
  if (!fs.existsSync(journalDirectory)) {
    return [];
  }

  const files = await fs.promises.readdir(journalDirectory).catch(() => []);
  const journals = [];

  for (const fileName of files) {
    if (!fileName.endsWith('.json')) {
      continue;
    }

    try {
      const journal = await readJsonFile(path.join(journalDirectory, fileName));
      if (journal?.kind === 'environment-rename') {
        journals.push(journal);
      }
    } catch (error) {
      console.error(`Failed to read environment rename journal ${fileName}:`, error);
    }
  }

  return journals.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
};

const loadEnvironmentRenameJournal = async (collectionPathname, journalId) =>
  readJsonFile(renameJournalPath(collectionPathname, journalId));

const recoverEnvironmentRenameJournal = async ({ collectionPathname, journalId }) => {
  if (!/^env-rename-[a-z0-9]+-[a-f0-9]{12}$/.test(journalId || '')) {
    throw new Error('Invalid environment rename journal id');
  }

  const journal = await loadEnvironmentRenameJournal(collectionPathname, journalId);
  if (!journal) {
    throw new Error(`Environment rename journal not found: ${journalId}`);
  }

  const environmentsDirPath = path.join(collectionPathname, 'environments');
  const report = await migrateEnvironmentRenameReferences({
    environmentsDirPath,
    format: journal.format,
    oldName: journal.oldName,
    newName: journal.newName,
    journal,
    collectionPathname
  });

  if (report.failedCount === 0) {
    await removeRenameJournal(collectionPathname, journal.id);
    return { ...report, journalId: journal.id, status: 'completed' };
  }

  return { ...report, journalId: journal.id, status: 'partial' };
};

module.exports = {
  RENAME_JOURNAL_DIRECTORY,
  renameJournalPath,
  planEnvironmentRenameReferences,
  migrateEnvironmentRenameReferences,
  renameEnvironmentExtendsReferences,
  createEnvironmentRenameJournal,
  updateEnvironmentRenameJournal,
  listEnvironmentRenameJournals,
  loadEnvironmentRenameJournal,
  recoverEnvironmentRenameJournal,
  removeRenameJournal
};
