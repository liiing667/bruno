import fs from 'fs';
import path from 'path';
import { test, expect, Page, ElectronApplication } from '../../../playwright';
import {
  addEnvironmentVariables,
  buildCommonLocators,
  closeAllCollections,
  createCollection,
  createEnvironment,
  createRequest,
  getResponseBody,
  openCollectionFromDialog,
  openEnvironmentConfigTab,
  openEnvironmentInSettings,
  openRequest,
  openUrlVarTooltip,
  renameEnvironment,
  saveEnvironment,
  selectEnvironment,
  sendRequest,
  setEnvironmentInheritance,
  setRequestUrlAndSave,
  type EnvironmentVariable
} from '../../../pages';
import { waitForReadyPage } from '../../../utils';

// Operational acceptance for reviewable environment inheritance evolution:
//  1. A cross secret/plain same-name override keeps both rows while the variable preview names one
//     unique effective source, and the request sends exactly that source's value.
//  2. A parent rename shows its impact before running, a child write failure is reported instead of
//     swallowed, recovery retries only the failed reference, and after the app restarts/reopens the
//     collection the editor and the request still agree on values and the full inherited dependency
//     chain.

type ChainVariable = EnvironmentVariable & { disabled?: boolean };

const PARENT = {
  name: 'review-parent',
  renamedName: 'review-parent-renamed',
  variables: {
    host: { name: 'host', value: 'http://localhost:8081' } as ChainVariable,
    // Secret in the parent; the child keeps the inherited secret twin next to its own plain row.
    sharedSecret: { name: 'cross_kind_key', value: 'parent-secret-value', isSecret: true } as ChainVariable,
    plainOnly: { name: 'parent_plain', value: 'parent-plain-value' } as ChainVariable
  }
};

const HEALTHY_CHILD = {
  name: 'review-healthy-child',
  variables: {
    own: { name: 'healthy_own', value: 'healthy-own-value' } as ChainVariable
  }
};

const BLOCKED_CHILD = {
  name: 'review-blocked-child',
  variables: {
    own: { name: 'blocked_own', value: 'blocked-own-value' } as ChainVariable,
    // Plain row sharing the parent secret's name. Both rows must survive in the editor.
    plainTwin: { name: PARENT.variables.sharedSecret.name, value: 'child-plain-twin' } as ChainVariable
  }
};

const REQUEST_NAME = 'cross-kind-echo';
const REQUEST_URL = '{{host}}/api/echo/everything';

const environmentFile = (collectionsDir: string, collectionName: string, envName: string) =>
  path.join(collectionsDir, collectionName, 'environments', `${envName}.yml`);

const buildChain = async (page: Page, collectionName: string, collectionsDir: string) => {
  await createCollection(page, collectionName, collectionsDir, 'yml');

  await createEnvironment(page, PARENT.name);
  await addEnvironmentVariables(page, Object.values(PARENT.variables));
  await saveEnvironment(page);

  for (const definition of [HEALTHY_CHILD, BLOCKED_CHILD]) {
    await createEnvironment(page, definition.name);
    await addEnvironmentVariables(page, Object.values(definition.variables));
    await saveEnvironment(page);
    await setEnvironmentInheritance(page, PARENT.name);
  }
};

test.describe('Reviewable environment inheritance evolution', () => {
  test.afterEach(async ({ page }) => {
    if (!page.isClosed()) {
      await closeAllCollections(page).catch(() => {});
    }
  });

  test('cross-secret-type override keeps both rows while the preview and request resolve one unique source', async ({
    page,
    createTmpDir
  }) => {
    const { environment, varInfoPopup } = buildCommonLocators(page);
    const collectionName = 'Cross Kind Review';
    const collectionsDir = await createTmpDir('cross-kind-review');

    await test.step('Build a parent secret inherited next to a child plain row of the same name', async () => {
      await buildChain(page, collectionName, collectionsDir);
      await selectEnvironment(page, BLOCKED_CHILD.name);
    });

    await test.step('The editor retains the inherited secret and the own plain twin', async () => {
      await openEnvironmentConfigTab(page);
      await openEnvironmentInSettings(page, BLOCKED_CHILD.name);

      await expect(environment.inheritedVarRow(PARENT.variables.sharedSecret.name)).toBeVisible();
      await expect(environment.varRow(BLOCKED_CHILD.variables.plainTwin.name)).toBeVisible();

      // The table marks every row participating in a multi-source name with an explanation.
      await expect(environment.inheritedSourceResolutionIndicator(PARENT.variables.sharedSecret.name)).toBeVisible();
      await expect(environment.sourceResolutionIndicator(BLOCKED_CHILD.variables.plainTwin.name)).toBeVisible();

      const inheritedExplanation = environment
        .inheritedSourceResolutionIndicator(PARENT.variables.sharedSecret.name)
        .getAttribute('aria-label');
      await expect(inheritedExplanation).resolves.toContain('Unique effective source');
    });

    await test.step('The variable preview names the inherited secret as the unique source', async () => {
      await createRequest(page, REQUEST_NAME, collectionName, { method: 'POST' });
      await openRequest(page, collectionName, REQUEST_NAME, { persist: true });
      await setRequestUrlAndSave(page, REQUEST_URL);
      await selectEnvironment(page, BLOCKED_CHILD.name);

      const tooltip = await openUrlVarTooltip(page, PARENT.variables.sharedSecret.name);

      await expect(varInfoPopup.sourceResolution(tooltip)).toBeVisible();
      await expect(varInfoPopup.uniqueSourceName(tooltip)).toHaveText(PARENT.name);
      await expect(varInfoPopup.uniqueSourceKind(tooltip)).toHaveText('Secret');
      await expect(varInfoPopup.sourceReason(tooltip)).toContain('Secret precedence');
      await expect(varInfoPopup.sourceAlternatives(tooltip)).toContainText(BLOCKED_CHILD.name);
    });

    await test.step('The request sends the secret value, never the retained plain twin', async () => {
      await sendRequest(page, 200);
      const body = await getResponseBody(page);
      expect(body).toContain(PARENT.variables.sharedSecret.value);
      expect(body).not.toContain(BLOCKED_CHILD.variables.plainTwin.value);
    });
  });

  test('an interrupted parent rename reports the partial failure, recovers, and survives reopening the collection', async ({
    page,
    restartApp,
    createTmpDir
  }, testInfo) => {
    // Restarting Electron plus a real request is well beyond the default 30s budget.
    testInfo.setTimeout(180_000);

    const { environment } = buildCommonLocators(page);
    const collectionName = 'Rename Review Recovery';
    const collectionsDir = await createTmpDir('rename-review-recovery');
    const collectionPath = path.join(collectionsDir, collectionName);
    const blockedChildPath = environmentFile(collectionsDir, collectionName, BLOCKED_CHILD.name);
    const healthyChildPath = environmentFile(collectionsDir, collectionName, HEALTHY_CHILD.name);
    const readExtends = (filePath: string) =>
      fs.readFileSync(filePath, 'utf8').split('\n').find((line) => line.startsWith('extends:'))?.trim();

    if (process.getuid && process.getuid() === 0) {
      test.skip(true, 'root bypasses the read-only file permission used to inject the write failure');
    }

    await test.step('Build the inheritance chain and a request on the blocked child', async () => {
      await buildChain(page, collectionName, collectionsDir);

      await createRequest(page, REQUEST_NAME, collectionName, { method: 'POST' });
      await openRequest(page, collectionName, REQUEST_NAME, { persist: true });
      await setRequestUrlAndSave(page, REQUEST_URL);
      await selectEnvironment(page, BLOCKED_CHILD.name);
      await sendRequest(page, 200);
      expect(await getResponseBody(page)).toContain(PARENT.variables.sharedSecret.value);
    });

    await test.step('The impact review lists every exact extends dependency before renaming', async () => {
      await openEnvironmentConfigTab(page);
      await openEnvironmentInSettings(page, PARENT.name);
      await renameEnvironment(page, PARENT.renamedName, { confirmImpactReview: false });

      await expect(environment.renameImpactModal()).toBeVisible();
      await expect(environment.renameImpactOldName()).toHaveText(PARENT.name);
      await expect(environment.renameImpactNewName()).toHaveText(PARENT.renamedName);
      await expect(environment.renameImpactReference(HEALTHY_CHILD.name)).toBeVisible();
      await expect(environment.renameImpactReference(BLOCKED_CHILD.name)).toBeVisible();
      await expect(environment.renameImpactDraftProtection()).toBeVisible();
    });

    await test.step('One blocked child file makes the rename report partial instead of hiding the failure', async () => {
      fs.chmodSync(blockedChildPath, 0o444);

      await environment.renameImpactSubmit().click();

      await expect(environment.renameRecoveryModal()).toBeVisible({ timeout: 30_000 });
      await expect(environment.renameRecoveryFailure(BLOCKED_CHILD.name)).toBeVisible();
      await expect(environment.renameRecoveryFailure(HEALTHY_CHILD.name)).toHaveCount(0);

      // The parent move and the healthy child already committed; the blocked child still points
      // at the old name so the failure is visible on disk rather than silently half-migrated.
      await expect
        .poll(() => fs.existsSync(environmentFile(collectionsDir, collectionName, PARENT.renamedName)))
        .toBe(true);
      await expect.poll(() => readExtends(healthyChildPath)).toBe(`extends: ${PARENT.renamedName}`);
      await expect.poll(() => readExtends(blockedChildPath)).toBe(`extends: ${PARENT.name}`);
    });

    await test.step('Restoring permissions and retrying resumes the migration and clears the journal', async () => {
      fs.chmodSync(blockedChildPath, 0o644);

      await environment.renameRecoveryRetry().click();
      await expect(environment.renameRecoveryModal()).toHaveCount(0, { timeout: 30_000 });

      await expect.poll(() => readExtends(blockedChildPath)).toBe(`extends: ${PARENT.renamedName}`);
      await expect
        .poll(() => fs.existsSync(path.join(collectionPath, '.bruno', 'environment-rename-journals')))
        .toBe(false);
    });

    await test.step('After an app restart and collection reopen, the editor and request show the same values', async () => {
      await closeAllCollections(page);

      const restartedApp: ElectronApplication = await restartApp();
      const restartedPage = await waitForReadyPage(restartedApp);
      const restartedLocators = buildCommonLocators(restartedPage);

      await openCollectionFromDialog(restartedPage, restartedApp, collectionPath);
      await restartedLocators.sidebar.collection(collectionName).waitFor({ state: 'visible', timeout: 30_000 });

      // No recovery gate should appear: the journal was cleaned up after a successful resume.
      await expect(restartedLocators.environment.renameRecoveryModal()).toHaveCount(0);

      await openEnvironmentConfigTab(restartedPage);
      await openEnvironmentInSettings(restartedPage, BLOCKED_CHILD.name);
      await expect(restartedLocators.environment.detailsTitle()).toHaveText(BLOCKED_CHILD.name);
      await expect(restartedLocators.environment.inheritedVarRow(PARENT.variables.sharedSecret.name)).toBeVisible();
      await expect(restartedLocators.environment.varRow(BLOCKED_CHILD.variables.plainTwin.name)).toBeVisible();
      await expect(
        restartedLocators.environment.inheritedVarValue(PARENT.variables.plainOnly.name)
      ).toHaveText(PARENT.variables.plainOnly.value);

      await selectEnvironment(restartedPage, BLOCKED_CHILD.name);
      await openRequest(restartedPage, collectionName, REQUEST_NAME);
      await sendRequest(restartedPage, 200);
      const body = await getResponseBody(restartedPage);
      expect(body).toContain(PARENT.variables.sharedSecret.value);
      expect(body).not.toContain(BLOCKED_CHILD.variables.plainTwin.value);
    });
  });
});
