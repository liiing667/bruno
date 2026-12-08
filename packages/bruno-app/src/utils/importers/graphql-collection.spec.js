import {
  buildGraphqlCollectionFromPreview,
  createGraphqlImportPreview,
  createGraphqlDocumentImportData,
  isGraphqlMultiOperationDocumentText,
  isGraphqlCollectionData
} from './graphql-collection';

const FIXTURE = {
  format: 'graphql-multi-operation-collection',
  name: 'Local GraphQL Operations',
  endpoint: 'http://127.0.0.1:41731/graphql',
  selectedOperationName: 'CreateUser',
  document: `
    query GetUser($id: ID!, $verbose: Boolean = false) {
      user(id: $id) { id name email @include(if: $verbose) }
    }
    mutation CreateUser($name: String!, $email: String!, $age: Int = 30) {
      createUser(input: { name: $name, email: $email, age: $age }) { id name email age }
    }
  `,
  operationVariables: {
    GetUser: { id: 'user-1', traceId: 'unused-draft-key' },
    CreateUser: { name: 'Ada Lovelace', email: 'ada@example.com', age: 'thirty' }
  }
};

describe('GraphQL multi-operation collection import', () => {
  it('detects explicit multi-operation collections and object variables', () => {
    expect(isGraphqlCollectionData(FIXTURE)).toBe(true);
    expect(isGraphqlCollectionData({ query: 'query One { user { id } }' })).toBe(false);
    expect(isGraphqlCollectionData({ query: 'query A { a } query B { b }' })).toBe(true);
  });

  it('creates per-operation drafts without failing on object variables', () => {
    const preview = createGraphqlImportPreview(FIXTURE);

    expect(preview.operations.map((operation) => operation.name)).toEqual(['GetUser', 'CreateUser']);
    expect(preview.selectedOperationName).toBe('CreateUser');
    expect(JSON.parse(preview.drafts.GetUser)).toEqual({ id: 'user-1', traceId: 'unused-draft-key' });
    expect(JSON.parse(preview.drafts.CreateUser).age).toBe('thirty');
    expect(typeof preview.drafts.CreateUser).toBe('string');
  });

  it('builds one GraphQL request that preserves selection and all drafts', () => {
    const preview = createGraphqlImportPreview(FIXTURE);
    preview.drafts.CreateUser = JSON.stringify(
      { name: 'Ada Lovelace', email: 'ada@example.com', age: 36 },
      null,
      2
    );

    const collection = buildGraphqlCollectionFromPreview(preview);
    const item = collection.items[0];
    const graphql = item.request.body.graphql;

    expect(collection.version).toBe('1');
    expect(item.type).toBe('graphql-request');
    expect(item.request.url).toBe('http://127.0.0.1:41731/graphql');
    expect(graphql.operationName).toBe('CreateUser');
    expect(JSON.parse(graphql.variables).age).toBe(36);
    expect(graphql.variableDrafts.GetUser).toContain('"id"');
    expect(graphql.variableDrafts.CreateUser).toContain('"age": 36');
    expect(graphql.query).toContain('query GetUser');
    expect(graphql.query).toContain('mutation CreateUser');
  });

  it('supports an operations array with object variables for each operation', () => {
    const preview = createGraphqlImportPreview({
      name: 'Operations Array',
      endpoint: 'http://example.com/graphql',
      operations: [
        {
          name: 'GetUser',
          query: 'query GetUser($id: ID!) { user(id: $id) { id } }',
          variables: { id: 7 }
        },
        {
          name: 'CreateUser',
          query: 'mutation CreateUser($name: String!) { createUser(input: { name: $name }) { id } }',
          variables: { name: 'Ada' }
        }
      ]
    });

    expect(preview.document).toContain('query GetUser');
    expect(preview.document).toContain('mutation CreateUser');
    expect(JSON.parse(preview.drafts.GetUser).id).toBe(7);
    expect(JSON.parse(preview.drafts.CreateUser).name).toBe('Ada');
  });

  it('recognizes a raw .graphql document containing multiple operations', () => {
    const documentText = 'query A { a }\nmutation B { b }';
    expect(isGraphqlMultiOperationDocumentText(documentText)).toBe(true);
    expect(isGraphqlMultiOperationDocumentText('query Only { a }')).toBe(false);
    expect(createGraphqlDocumentImportData(documentText, 'operations.graphql')).toMatchObject({
      format: 'graphql-collection',
      name: 'operations',
      document: documentText
    });
  });
});
