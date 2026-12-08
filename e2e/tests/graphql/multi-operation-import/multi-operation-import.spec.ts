import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { ElectronApplication } from '@playwright/test';
import { parse as parseYaml } from 'yaml';
import { test, expect } from '../../../playwright';
import {
  closeAllCollections,
  openCollection,
  openCollectionFromDialog
} from '../../../pages/collection/manage';
import { closeAllTabs, buildRequestTabsLocators } from '../../../pages/app-shell/tabs';
import { buildSidebarLocators } from '../../../pages/sidebar/collection-tree';
import { openGraphqlVariablesPane, buildGraphqlVariablesLocators } from '../../../pages/request/graphql-variables';
import { readEditorValue } from '../../../pages/shared-ui/autocomplete';
import { saveRequest } from '../../../pages/request/pane';
import { sendRequest } from '../../../pages/request/send';
import { selectImportFiles } from '../../../pages/open-collection-modal/import-page';
import {
  MULTI_OPERATION_COLLECTION_NAME,
  MULTI_OPERATION_REQUEST_NAME,
  buildMultiOperationImportLocators,
  continueFromGraphqlImportPreview,
  repairCreateUserVariables,
  switchGraphqlOperationInEditor
} from '../../../pages/graphql/multi-operation-import';
import { startGraphqlValidationServer } from './fixtures/graphql-validation-server';

test.describe('GraphQL multi-operation collection import', () => {
  test.afterEach(async ({ page }) => {
    await closeAllCollections(page).catch(() => undefined);
  });

  test('imports preview, repairs variables, preserves operation drafts through send and reopen', async ({
    page,
    electronApp,
    createTmpDir
  }, testInfo) => {
    const validationServer = await startGraphqlValidationServer(
      testInfo.outputPath('graphql-validation-requests.json')
    );

    try {
      const templatePath = path.join(__dirname, 'fixtures', 'graphql-multi-operation-collection.template.json');
      const template = await fs.readFile(templatePath, 'utf8');
      const fixtureDir = await createTmpDir('graphql-multi-operation-fixture');
      const fixturePath = path.join(fixtureDir, 'graphql-multi-operation-collection.json');
      await fs.writeFile(fixturePath, template.replace('__GRAPHQL_ENDPOINT__', validationServer.url), 'utf8');

      const collectionLocation = await createTmpDir('graphql-multi-operation-collection');
      const collectionDir = path.join(collectionLocation, MULTI_OPERATION_COLLECTION_NAME);
      const sidebar = buildSidebarLocators(page);
      const tabs = buildRequestTabsLocators(page);
      const multi = buildMultiOperationImportLocators(page);
      const graphqlVariables = buildGraphqlVariablesLocators(page);

      await test.step('Open the import preview and repair the invalid CreateUser variable type', async () => {
        await selectImportFiles(page, [fixturePath]);

        await multi.previewModal().waitFor({ state: 'visible' });
        await expect(multi.previewOperationTab('CreateUser')).toHaveAttribute('aria-selected', 'true');
        await expect(multi.previewVariableError()).toContainText('age must be an integer');

        await repairCreateUserVariables(page, {
          name: 'Ada Lovelace',
          email: 'ada@example.com',
          age: 36
        });

        await continueFromGraphqlImportPreview(page);

        const locationModal = page.getByTestId('import-collection-location-modal');
        await locationModal.waitFor({ state: 'visible' });
        await expect(locationModal).toContainText(MULTI_OPERATION_COLLECTION_NAME);
        await page.locator('#collection-location').fill(collectionLocation);
        await page.getByTestId('import-collection-location-modal-submit-btn').click();

        await expect(
          page.locator('#sidebar-collection-name').filter({ hasText: MULTI_OPERATION_COLLECTION_NAME })
        ).toBeVisible({ timeout: 30000 });
        await openCollection(page, MULTI_OPERATION_COLLECTION_NAME);
      });

      await test.step('Open the imported GraphQL request and verify the selected operation', async () => {
        await sidebar.request(MULTI_OPERATION_REQUEST_NAME).click();
        await tabs.requestTab(MULTI_OPERATION_REQUEST_NAME).waitFor({ state: 'visible' });
        await multi.editorOperationBar().waitFor({ state: 'visible' });
        await expect(multi.editorOperationTab('CreateUser')).toHaveAttribute('aria-selected', 'true');
        await openGraphqlVariablesPane(page);
      });

      await test.step('Switch to GetUser, keep its draft and send to the local validation endpoint', async () => {
        await switchGraphqlOperationInEditor(page, 'GetUser');
        await expect.poll(() => readEditorValue(graphqlVariables.editor())).toContain('"id": "user-1"');

        await sendRequest(page, 200);
        await expect.poll(() => validationServer.requests.length).toBe(1);

        const getRequest = validationServer.requests[0];
        expect(getRequest.operationName).toBe('GetUser');
        expect(getRequest.variables.id).toBe('user-1');
        expect(typeof getRequest.variables.id).toBe('string');
        expect(getRequest.query).toContain('query GetUser');
      });

      await test.step('Switch back to CreateUser, preserve the repaired number type and send', async () => {
        await switchGraphqlOperationInEditor(page, 'CreateUser');
        await expect.poll(() => readEditorValue(graphqlVariables.editor())).toContain('"age": 36');

        await sendRequest(page, 200);
        await expect.poll(() => validationServer.requests.length).toBe(2);

        const createRequest = validationServer.requests[1];
        expect(createRequest.operationName).toBe('CreateUser');
        expect(createRequest.variables.name).toBe('Ada Lovelace');
        expect(createRequest.variables.email).toBe('ada@example.com');
        expect(createRequest.variables.age).toBe(36);
        expect(typeof createRequest.variables.age).toBe('number');
        expect(createRequest.query).toContain('mutation CreateUser');
      });

      await test.step('Save and inspect the persisted OpenCollection YAML', async () => {
        await saveRequest(page);

        const files = await fs.readdir(collectionDir);
        const requestFiles = files.filter((file) => file.endsWith('.yml') && file !== 'opencollection.yml');
        expect(requestFiles).toHaveLength(1);

        const savedYaml = await fs.readFile(path.join(collectionDir, requestFiles[0]), 'utf8');
        const savedRequest = parseYaml(savedYaml) as any;
        const savedGraphql = savedRequest.graphql.body;

        expect(savedYaml).toContain('operationName: CreateUser');
        expect(savedYaml).toContain('variableDrafts:');
        expect(savedYaml).toContain('GetUser:');
        expect(savedYaml).toContain('CreateUser:');
        expect(savedGraphql.operationName).toBe('CreateUser');
        expect(JSON.parse(savedGraphql.variableDrafts.CreateUser).age).toBe(36);
        expect(JSON.parse(savedGraphql.variableDrafts.CreateUser).age).not.toBe('thirty');
      });

      await test.step('Reopen the collection from disk and verify selection and variable types', async () => {
        await closeAllTabs(page);
        await closeAllCollections(page);
        await openCollectionFromDialog(page, electronApp as ElectronApplication, collectionDir);

        await sidebar.request(MULTI_OPERATION_REQUEST_NAME).click();
        await tabs.requestTab(MULTI_OPERATION_REQUEST_NAME).waitFor({ state: 'visible' });
        await multi.editorOperationBar().waitFor({ state: 'visible' });

        await expect(multi.editorOperationTab('CreateUser')).toHaveAttribute('aria-selected', 'true');
        await expect(multi.editorOperationTab('GetUser')).toHaveAttribute('aria-selected', 'false');
        await openGraphqlVariablesPane(page);

        const reopenedVariables = JSON.parse(await readEditorValue(graphqlVariables.editor()));
        expect(reopenedVariables.age).toBe(36);
        expect(typeof reopenedVariables.age).toBe('number');
        expect(reopenedVariables.name).toBe('Ada Lovelace');

        await sendRequest(page, 200);
        await expect.poll(() => validationServer.requests.length).toBe(3);
        const reopenedRequest = validationServer.requests[2];
        expect(reopenedRequest.operationName).toBe('CreateUser');
        expect(reopenedRequest.variables.age).toBe(36);
        expect(typeof reopenedRequest.variables.age).toBe('number');
      });
    } finally {
      await validationServer.close();
    }
  });
});
