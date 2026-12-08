const bruToJson = require('../src/bruToJson');
const jsonToBru = require('../src/jsonToBru');

describe('GraphQL multi-operation BRU persistence', () => {
  const collectionJson = {
    meta: {
      name: 'Multi-operation GraphQL',
      type: 'graphql',
      seq: 1
    },
    http: {
      method: 'post',
      url: 'http://127.0.0.1:41731/graphql',
      auth: 'none',
      body: 'graphql'
    },
    body: {
      mode: 'graphql',
      graphql: {
        query: 'query GetUser($id: ID!) { user(id: $id) { id } }\n\nmutation CreateUser($name: String!) { createUser(input: { name: $name }) { id } }',
        variables: '{\n  "id": "user-1"\n}',
        operationName: 'CreateUser',
        variableDrafts: {
          GetUser: '{\n  "id": "user-1"\n}',
          CreateUser: '{\n  "name": "Ada",\n  "age": 36\n}'
        }
      }
    }
  };

  it('serializes and parses operation selection and per-operation drafts', () => {
    const bru = jsonToBru(collectionJson);

    expect(bru).toContain('body:graphql:operation {');
    expect(bru).toContain('CreateUser');
    expect(bru).toContain('body:graphql:operation-drafts {');
    expect(bru).toContain('"GetUser"');
    expect(bru).toContain('"CreateUser"');

    const parsed = bruToJson(bru);

    expect(parsed.body.graphql.query).toContain('query GetUser');
    expect(parsed.body.graphql.query).toContain('mutation CreateUser');
    expect(parsed.body.graphql.variables).toContain('"id": "user-1"');
    expect(parsed.body.graphql.operationName).toBe('CreateUser');
    expect(parsed.body.graphql.variableDrafts).toEqual(collectionJson.body.graphql.variableDrafts);
  });

  it('keeps legacy GraphQL blocks working without operation metadata', () => {
    const legacyBru = `meta {
  name: Legacy GraphQL
  type: graphql
  seq: 1
}
post {
  url: http://example.com/graphql
  body: graphql
}
body:graphql {
query GetUser {
  user {
    id
  }
}
}
body:graphql:vars {
{
  "id": 1
}
}
`;

    const parsed = bruToJson(legacyBru);
    expect(parsed.body.graphql.query).toContain('query GetUser');
    expect(parsed.body.graphql.variables).toContain('"id": 1');
    expect(parsed.body.graphql.operationName).toBeUndefined();
    expect(parsed.body.graphql.variableDrafts).toBeNull();
  });
});
