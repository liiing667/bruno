import { expect, type Page } from '../../playwright';

export const MULTI_OPERATION_COLLECTION_NAME = 'Local GraphQL Multi-Operation Collection';
export const MULTI_OPERATION_REQUEST_NAME = 'Multi-operation GraphQL';

export const buildMultiOperationImportLocators = (page: Page) => ({
  previewModal: () => page.getByTestId('graphql-import-preview-modal'),
  previewOperationTab: (operationName: string) =>
    page.getByTestId(`graphql-import-operation-tab-${operationName}`),
  previewVariablesInput: () => page.getByTestId('graphql-import-variables-input'),
  previewVariableError: () => page.getByTestId('graphql-import-variable-error'),
  previewContinueButton: () => page.getByTestId('graphql-import-preview-modal-submit-btn'),
  editorOperationBar: () => page.getByTestId('graphql-operation-bar'),
  editorOperationTab: (operationName: string) => page.getByTestId(`graphql-operation-tab-${operationName}`),
  editorVariableError: () => page.getByTestId('graphql-variable-error'),
  editorVariableWarning: () => page.getByTestId('graphql-variable-warning')
});

export const repairCreateUserVariables = async (page: Page, correctedVariables: Record<string, unknown>) => {
  const locators = buildMultiOperationImportLocators(page);
  await locators.previewVariablesInput().fill(JSON.stringify(correctedVariables, null, 2));
  await expect(locators.previewVariableError()).toHaveCount(0);
};

export const continueFromGraphqlImportPreview = async (page: Page) => {
  const locators = buildMultiOperationImportLocators(page);
  await locators.previewContinueButton().click();
  await expect(locators.previewModal()).toBeHidden();
};

export const switchGraphqlOperationInEditor = async (page: Page, operationName: string) => {
  const locators = buildMultiOperationImportLocators(page);
  await locators.editorOperationTab(operationName).click();
  await expect(locators.editorOperationTab(operationName)).toHaveAttribute('aria-selected', 'true');
};
