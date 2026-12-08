import parseItem from './parseItem';
import stringifyItem from './stringifyItem';

const baseItem: any = {
  uid: 'graphql-item-uid',
  type: 'graphql-request',
  seq: 1,
  name: 'Multi-operation GraphQL',
  tags: [],
  settings: {
    encodeUrl: true,
    followRedirects: true,
    maxRedirects: 5,
    timeout: 0,
    forwardAuthorizationHeader: false
  },
  request: {
    method: 'POST',
    url: 'http://127.0.0.1:41731/graphql',
    headers: [{ uid: 'header-1', name: 'Content-Type', value: 'application/json', enabled: true }],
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
      file: [],
      graphql: {
        query: 'query GetUser($id: ID!) { user(id: $id) { id } }\nmutation CreateUser($name: String!) { createUser(input: { name: $name }) { id } }',
        variables: '{\n  "name": "Ada",\n  "age": 36\n}',
        operationName: 'CreateUser',
        variableDrafts: {
          GetUser: '{\n  "id": "user-1"\n}',
          CreateUser: '{\n  "name": "Ada",\n  "age": 36\n}'
        }
      }
    },
    script: { req: null, res: null },
    vars: { req: [], res: [] },
    assertions: [],
    tests: null,
    docs: null
  },
  examples: []
};

describe('OpenCollection YAML GraphQL operation selection', () => {
  it('round-trips selected operation and per-operation variable drafts', () => {
    const yml = stringifyItem(baseItem);

    expect(yml).toContain('operationName: CreateUser');
    expect(yml).toContain('variableDrafts:');
    expect(yml).toContain('GetUser:');
    expect(yml).toContain('CreateUser:');

    const parsed = parseItem(yml);
    const graphql = parsed.request.body.graphql as any;

    expect(graphql.operationName).toBe('CreateUser');
    expect(graphql.variableDrafts).toEqual(baseItem.request.body.graphql.variableDrafts);
    expect(JSON.parse(graphql.variables).age).toBe(36);
    expect(graphql.query).toContain('mutation CreateUser');
  });

  it('does not emit selection metadata for legacy single-operation requests', () => {
    const legacyItem: any = {
      ...baseItem,
      request: {
        ...baseItem.request,
        body: {
          ...baseItem.request.body,
          graphql: { query: 'query GetUser { user { id } }', variables: '{}' }
        }
      }
    };

    const yml = stringifyItem(legacyItem);
    const parsed = parseItem(yml);
    const graphql = parsed.request.body.graphql as any;

    expect(yml).not.toContain('operationName:');
    expect(yml).not.toContain('variableDrafts:');
    expect(graphql.operationName || '').toBe('');
    expect(graphql.variableDrafts).toBeNull();
  });
});
