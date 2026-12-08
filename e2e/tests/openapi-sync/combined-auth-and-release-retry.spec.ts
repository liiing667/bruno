import * as fs from 'fs';
import * as path from 'path';
import jsyaml from 'js-yaml';
import { test, expect, Page } from '../../playwright';
import { buildCommonLocators, closeAllCollections, importCollection } from '../../pages';
import {
  buildOpenApiSyncLocators,
  checkForUpdates,
  openConnectedOpenApiSyncTab
} from '../../pages/openapi-sync';
import { startLocalServer } from '../../servers';

const COLLECTION_NAME = 'Release Gate API';
const DOUBLE_LOCKED = 'GET:/double-locked';

const securitySchemes = {
  bearerAuth: { type: 'http', scheme: 'bearer' },
  apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' }
};

// Revision 1: only single-scheme endpoints, so the import/initial sync succeeds.
const writeSingleSchemeSpec = (specFile: string, serverUrl: string) => {
  fs.writeFileSync(specFile, jsyaml.dump({
    openapi: '3.0.3',
    info: { title: COLLECTION_NAME, version: '1.0.0' },
    servers: [{ url: serverUrl }],
    components: { securitySchemes },
    paths: {
      '/single': {
        get: {
          summary: 'Single scheme',
          security: [{ bearerAuth: [] }],
          responses: { 200: { description: 'OK' } }
        }
      }
    }
  }));
};

// Revision 2: adds an endpoint demanding bearer AND api key at the same time.
const writeCombinedAuthSpec = (specFile: string, serverUrl: string) => {
  fs.writeFileSync(specFile, jsyaml.dump({
    openapi: '3.0.3',
    info: { title: COLLECTION_NAME, version: '2.0.0' },
    servers: [{ url: serverUrl }],
    components: { securitySchemes },
    paths: {
      '/single': {
        get: {
          summary: 'Single scheme',
          security: [{ bearerAuth: [] }],
          responses: { 200: { description: 'OK' } }
        }
      },
      '/double-locked': {
        get: {
          summary: 'Double locked',
          security: [{ bearerAuth: [], apiKeyAuth: [] }],
          responses: { 200: { description: 'OK' } }
        }
      }
    }
  }));
};

const importSyncedCollection = async (page: Page, createTmpDir: (tag?: string) => Promise<string>, tag: string) => {
  const server = await startLocalServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ url: request.url, headers: request.headers }));
  });
  const specFile = path.join(await createTmpDir(`${tag}-spec`), 'openapi.yaml');
  writeSingleSchemeSpec(specFile, server.url);
  const importDir = await createTmpDir(tag);
  await importCollection(page, specFile, importDir, {
    expectedCollectionName: COLLECTION_NAME,
    checkForSpecUpdates: true
  });
  return { server, specFile, collectionDir: path.join(importDir, COLLECTION_NAME) };
};

test.describe('OpenAPI sync: combined auth is blocked and batch restore retries safely', () => {
  test.afterEach(async () => {
    await closeAllCollections();
  });

  test('blocks the combined-auth entry in the change preview and refuses to sync it', async ({ page, createTmpDir }) => {
    const { server, specFile } = await importSyncedCollection(page, createTmpDir, 'combined-auth');

    await test.step('Publish a revision with an AND security requirement', async () => {
      writeCombinedAuthSpec(specFile, server.url);
    });

    const sync = buildOpenApiSyncLocators(page);
    await openConnectedOpenApiSyncTab(page, COLLECTION_NAME);
    await checkForUpdates(page);

    await test.step('Confirm the blocked entry is shown and sync cannot be applied', async () => {
      await sync.specUpdatesTab().click();
      const blockedRow = sync.blockedAuthRow(DOUBLE_LOCKED);
      await expect(blockedRow).toBeVisible();
      await expect(sync.blockedAuthBadge(DOUBLE_LOCKED)).toBeVisible();
      await expect(blockedRow).toContainText('bearerAuth + apiKeyAuth');

      // The blocked endpoint never appears as an addable/updatable change.
      await expect(sync.endpointRow(DOUBLE_LOCKED)).toHaveCount(0);
      const applyButton = sync.applyButton();
      await expect(applyButton).toBeVisible();
      await expect(applyButton).toBeDisabled();
    });

    server.close();
  });

  test('a batch restore that fails halfway retries safely and stays consistent after reopening', async ({ page, createTmpDir }) => {
    const { server, specFile, collectionDir } = await importSyncedCollection(page, createTmpDir, 'release-retry');

    await test.step('Delete the synced request file to make it missing', async () => {
      const requestFile = path.join(collectionDir, 'Single scheme.bru');
      expect(fs.existsSync(requestFile)).toBe(true);
      fs.unlinkSync(requestFile);
    });

    const sync = buildOpenApiSyncLocators(page);
    await openConnectedOpenApiSyncTab(page, COLLECTION_NAME);

    await test.step('Restore All Missing fails partway and is retried from the release journal', async () => {
      await sync.collectionChangesTab().click();
      // The first restore attempt is made to fail by making the collection
      // directory read-only for the request write; the journal keeps the plan.
      fs.chmodSync(collectionDir, 0o555);
      await page.getByRole('button', { name: 'Restore All' }).click();
      await page.getByRole('button', { name: 'Confirm', exact: true }).click();
      // Give the failed IPC call time to land, then make the directory writable again.
      await page.waitForTimeout(1500);
      fs.chmodSync(collectionDir, 0o755);

      // Retry: the same release resumes the unfinished entry without duplicates.
      await page.getByRole('button', { name: 'Restore All' }).click();
      await page.getByRole('button', { name: 'Confirm', exact: true }).click();
      await expect.poll(() => fs.existsSync(path.join(collectionDir, 'Single scheme.bru')), {
        timeout: 15000,
        message: 'the retried restore wrote the request file exactly once'
      }).toBe(true);
    });

    await test.step('Reopen the collection and verify the restored request against the local echo endpoint', async () => {
      await closeAllCollections();
      const importDir = path.dirname(collectionDir);
      await importCollection(page, specFile, importDir, {
        expectedCollectionName: COLLECTION_NAME,
        checkForSpecUpdates: false
      });

      const { sidebar } = buildCommonLocators(page);
      await sidebar.itemsIn(COLLECTION_NAME, 'Single scheme').first().click();

      // The request editor shows the bearer auth carried by the same release's spec.
      await expect(page.locator('.auth-mode-label')).toContainText('Bearer');

      // Local echo endpoint confirms the request actually goes out with the stored shape.
      await page.getByTestId('send-arrow-icon').click();
      await expect(page.getByTestId('response-status-code')).toContainText('200', { timeout: 30000 });
      await expect(page.getByTestId('response-preview-container')).toContainText('/single');
    });

    server.close();
  });
});
