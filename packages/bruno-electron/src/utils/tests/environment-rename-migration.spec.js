const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const { parseEnvironment } = require('@usebruno/filestore');
const {
  planEnvironmentRenameReferences,
  migrateEnvironmentRenameReferences,
  createEnvironmentRenameJournal,
  listEnvironmentRenameJournals,
  recoverEnvironmentRenameJournal
} = require('../environments');

const format = 'yml';

describe('environment rename migration planning and recovery', () => {
  let collectionPath;
  let environmentsDirPath;

  const envFile = (name) => path.join(environmentsDirPath, `${name}.${format}`);
  const writeEnv = (name, extendsName) =>
    fs.writeFile(envFile(name), `name: ${name}\nextends: ${extendsName}\nvariables: []\n`);
  const readExtends = async (name) => parseEnvironment(await fs.readFile(envFile(name), 'utf8'), { format }).extends;

  beforeEach(async () => {
    collectionPath = await fs.mkdtemp(path.join(os.tmpdir(), 'bruno-rename-migration-'));
    environmentsDirPath = path.join(collectionPath, 'environments');
    await fs.mkdir(environmentsDirPath, { recursive: true });
  });

  afterEach(async () => {
    await fs.chmod(envFile('blocked'), 0o644).catch(() => {});
    await fs.rm(collectionPath, { recursive: true, force: true });
  });

  it('plans only exact references and reports unreadable files', async () => {
    await fs.writeFile(envFile('base'), 'name: base\nvariables: []\n');
    await writeEnv('child-a', 'base');
    await writeEnv('child-b', 'base');
    await writeEnv('case-child', 'BASE');
    await fs.writeFile(envFile('list-child'), 'name: list-child\nextends:\n  - base\nvariables: []\n');
    await fs.writeFile(envFile('broken'), 'name: broken\nvariables: [\n');

    const plan = await planEnvironmentRenameReferences({
      environmentsDirPath,
      format,
      oldName: 'base',
      newName: 'base-renamed'
    });

    expect(plan.references.map((reference) => reference.environmentName).sort()).toEqual(['child-a', 'child-b']);
    expect(plan.unreadable.map((file) => file.fileName)).toContain('broken.yml');
    expect(plan.summary.referenceCount).toBe(2);
  });

  it('migrates every reference and returns a structured success report', async () => {
    await writeEnv('child-a', 'base');
    await writeEnv('child-b', 'base');

    const report = await migrateEnvironmentRenameReferences({
      environmentsDirPath,
      format,
      oldName: 'base',
      newName: 'base-renamed'
    });

    expect(report.updatedCount).toBe(2);
    expect(report.failedCount).toBe(0);
    expect(await readExtends('child-a')).toBe('base-renamed');
    expect(await readExtends('child-b')).toBe('base-renamed');
  });

  it('continues after a write failure, reports partial success, and resumes from the journal', async () => {
    if (process.getuid && process.getuid() === 0) {
      // Root bypasses file mode permissions; the IPC-level fault path is covered by integration tests.
      return;
    }

    await writeEnv('child-a', 'base');
    await writeEnv('blocked', 'base');
    await fs.chmod(envFile('blocked'), 0o444);

    const journal = await createEnvironmentRenameJournal({
      collectionPathname: collectionPath,
      format,
      oldName: 'base',
      newName: 'base-renamed'
    });

    const partial = await migrateEnvironmentRenameReferences({
      environmentsDirPath,
      format,
      oldName: 'base',
      newName: 'base-renamed',
      journal,
      collectionPathname: collectionPath
    });

    expect(partial.updatedCount).toBe(1);
    expect(partial.failedCount).toBe(1);
    expect(partial.references.find((reference) => reference.environmentName === 'blocked').status).toBe('failed');
    expect(await readExtends('child-a')).toBe('base-renamed');
    expect(await readExtends('blocked')).toBe('base');

    const journals = await listEnvironmentRenameJournals(collectionPath);
    expect(journals).toHaveLength(1);
    expect(journals[0].id).toBe(journal.id);

    await fs.chmod(envFile('blocked'), 0o644);
    const recovered = await recoverEnvironmentRenameJournal({ collectionPathname: collectionPath, journalId: journal.id });

    expect(recovered.status).toBe('completed');
    expect(recovered.failedCount).toBe(0);
    expect(await readExtends('blocked')).toBe('base-renamed');
    expect(await listEnvironmentRenameJournals(collectionPath)).toHaveLength(0);
  });
});
