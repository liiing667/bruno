import { uuid } from 'utils/common';
import { normalizeVariablesText, parseGraphqlOperations } from 'utils/graphql/multiOperation';

export const GRAPHQL_COLLECTION_FORMAT = 'graphql-collection';
export const GRAPHQL_DOCUMENT_FILE_EXTENSION = /\.(?:graphql|gql)$/i;

const GRAPHQL_COLLECTION_MARKERS = new Set([
  'graphql-collection',
  'graphql-multi-operation-collection',
  'graphql-operations-collection',
  'graphql-operations'
]);

const OPERATION_PATTERN = /\b(?:query|mutation|subscription)\b/;

export const isGraphqlMultiOperationDocumentText = (text) => {
  if (typeof text !== 'string' || !text.trim()) {
    return false;
  }
  const parsed = parseGraphqlOperations(text);
  return parsed.ok && parsed.operations.length > 1;
};

export const createGraphqlDocumentImportData = (text, fileName = '') => ({
  format: GRAPHQL_COLLECTION_FORMAT,
  name: fileName.replace(GRAPHQL_DOCUMENT_FILE_EXTENSION, '') || 'GraphQL Document',
  document: text
});

const getSourceName = (data = {}) =>
  data.name || data.title || data.collection?.name || data.metadata?.name || 'GraphQL Collection';

const getSourceEndpoint = (data = {}, operations = []) =>
  data.endpoint ||
  data.url ||
  data.graphql?.url ||
  data.server?.url ||
  data.target?.url ||
  operations.find((operation) => operation?.url || operation?.endpoint)?.url ||
  operations.find((operation) => operation?.url || operation?.endpoint)?.endpoint ||
  '';

const asSourceOperations = (data = {}) => {
  if (Array.isArray(data.operations)) {
    return data.operations
      .map((operation, index) => ({
        name: operation?.name || operation?.operationName || operation?.id || `Operation ${index + 1}`,
        query: operation?.query || operation?.document || operation?.graphql?.query || '',
        variables: operation?.variables ?? operation?.variablesText ?? operation?.variableValues ?? null,
        url: operation?.url || operation?.endpoint || '',
        selected: Boolean(operation?.selected || operation?.isSelected)
      }))
      .filter((operation) => typeof operation.query === 'string' && operation.query.trim());
  }

  const query = data.document || data.query || data.graphql?.query || data.spec?.query || '';
  if (typeof query === 'string' && query.trim()) {
    return [
      {
        name: data.selectedOperationName || data.operationName || data.name || 'GraphQL operation',
        query,
        variables: data.variables ?? data.variablesText ?? null,
        url: getSourceEndpoint(data),
        selected: true
      }
    ];
  }

  return [];
};

export const isGraphqlCollectionData = (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false;
  }

  if (GRAPHQL_COLLECTION_MARKERS.has(data.format) || GRAPHQL_COLLECTION_MARKERS.has(data.kind) || GRAPHQL_COLLECTION_MARKERS.has(data.type)) {
    return true;
  }

  const sourceOperations = asSourceOperations(data);
  if (sourceOperations.length > 0 && sourceOperations.some((operation) => OPERATION_PATTERN.test(operation.query))) {
    if (Array.isArray(data.operations)) {
      return true;
    }

    const parsed = parseGraphqlOperations(sourceOperations[0].query);
    return parsed.ok && parsed.operations.length > 1;
  }

  return false;
};

const collectVariableMaps = (data, sourceOperations) => {
  const maps = {};

  const addMap = (map) => {
    if (!map || typeof map !== 'object' || Array.isArray(map)) {
      return;
    }
    Object.entries(map).forEach(([operationName, variables]) => {
      if (operationName && variables !== undefined) {
        maps[operationName] = variables;
      }
    });
  };

  addMap(data.operationVariables);
  addMap(data.variablesByOperation);
  addMap(data.variableDrafts);
  addMap(data.operationsVariables);

  sourceOperations.forEach((operation) => {
    if (operation.name && operation.variables !== null && operation.variables !== undefined) {
      maps[operation.name] = operation.variables;
    }
  });

  return maps;
};

/**
 * Build the editable import-preview state. Object-valued variables are converted
 * to pretty JSON strings here so one malformed/object payload can never abort the
 * whole collection import.
 */
export const createGraphqlImportPreview = (rawData = {}) => {
  const sourceOperations = asSourceOperations(rawData);
  const documentQuery = sourceOperations.map((operation) => operation.query.trim()).filter(Boolean).join('\n\n');
  const parsed = parseGraphqlOperations(documentQuery);
  const operations = parsed.ok ? parsed.operations : [];
  const variableMaps = collectVariableMaps(rawData, sourceOperations);
  const endpoint = getSourceEndpoint(rawData, sourceOperations);
  const explicitSelection =
    rawData.selectedOperationName ||
    rawData.selectedOperation ||
    rawData.operationName ||
    sourceOperations.find((operation) => operation.selected)?.name ||
    '';

  const selectedOperationName = operations.some((operation) => operation.name === explicitSelection)
    ? explicitSelection
    : operations[0]?.name || explicitSelection || '';

  const drafts = {};
  operations.forEach((operation) => {
    let variables = variableMaps[operation.name];

    if (variables === undefined && operation.name === selectedOperationName) {
      variables = rawData.variables ?? rawData.variablesText ?? null;
    }

    drafts[operation.name] = normalizeVariablesText(variables ?? {});
  });

  return {
    name: getSourceName(rawData),
    requestName: rawData.requestName || rawData.request?.name || '',
    endpoint,
    document: documentQuery,
    operations,
    parseError: parsed.error?.message || '',
    selectedOperationName,
    drafts,
    rawData
  };
};

export const updateGraphqlPreviewDraft = (preview, operationName, variablesText) => ({
  ...preview,
  drafts: {
    ...preview.drafts,
    [operationName]: variablesText
  }
});

export const selectGraphqlPreviewOperation = (preview, operationName) => ({
  ...preview,
  selectedOperationName: operationName
});

const createGraphqlHeader = (name, value) => ({
  uid: uuid(),
  name,
  value,
  description: '',
  enabled: true
});

/**
 * Convert reviewed preview state into the in-memory Bruno collection model.
 * The selected operation and every operation draft are retained on the GraphQL
 * body so switching in the editor never loses another operation's draft.
 */
export const buildGraphqlCollectionFromPreview = (preview) => {
  const selectedOperationName = preview.selectedOperationName || preview.operations[0]?.name || '';
  const selectedVariables = preview.drafts[selectedOperationName] ?? '{}';
  const requestName = preview.requestName || `${preview.name || 'GraphQL'} operations`;

  const graphql = {
    query: preview.document || '',
    variables: selectedVariables,
    operationName: selectedOperationName,
    variableDrafts: { ...(preview.drafts || {}) }
  };

  const request = {
    method: 'POST',
    url: preview.endpoint || '',
    headers: [createGraphqlHeader('Content-Type', 'application/json')],
    params: [],
    auth: { mode: 'none' },
    body: {
      mode: 'graphql',
      json: null,
      text: null,
      xml: null,
      sparql: null,
      formUrlEncoded: [],
      multipartForm: [],
      graphql,
      file: []
    },
    script: { req: null, res: null },
    vars: { req: [], res: [] },
    assertions: [],
    tests: null,
    docs: null
  };

  const item = {
    uid: uuid(),
    type: 'graphql-request',
    seq: 1,
    name: requestName,
    tags: [],
    description: '',
    request,
    settings: {
      encodeUrl: true,
      followRedirects: true,
      maxRedirects: 5,
      timeout: 0,
      forwardAuthorizationHeader: false
    },
    fileContent: null,
    root: null,
    items: [],
    examples: [],
    filename: null,
    pathname: null
  };

  return {
    version: '1',
    uid: uuid(),
    name: preview.name || 'GraphQL Collection',
    items: [item],
    environments: [],
    runtimeVariables: {},
    activeEnvironmentUid: null,
    brunoConfig: {
      type: 'collection',
      name: preview.name || 'GraphQL Collection',
      ignore: ['node_modules', '.git']
    }
  };
};

export const convertGraphqlCollectionToBruno = (rawData) =>
  buildGraphqlCollectionFromPreview(createGraphqlImportPreview(rawData));
