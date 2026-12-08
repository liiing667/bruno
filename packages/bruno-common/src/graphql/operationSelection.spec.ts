import {
  extractGraphqlOperationNames,
  resolveGraphqlOperationName
} from './operationSelection';

describe('GraphQL operation selection', () => {
  const document = `
    query GetUser($id: ID!) { user(id: $id) { id name } }
    mutation CreateUser($name: String!) { createUser(input: { name: $name }) { id } }
    subscription UserEvents { userEvents { id } }
  `;

  it('extracts named operations without treating fields as operations', () => {
    expect(extractGraphqlOperationNames(document)).toEqual(['GetUser', 'CreateUser', 'UserEvents']);
    expect(extractGraphqlOperationNames('{ query { id } }')).toEqual([]);
  });

  it('prefers the persisted explicit selection', () => {
    expect(resolveGraphqlOperationName({ query: document, operationName: 'CreateUser' })).toBe('CreateUser');
    expect(resolveGraphqlOperationName({ query: document, selectedOperationName: 'UserEvents' })).toBe('UserEvents');
  });

  it('keeps legacy single-operation requests unchanged without adding operationName', () => {
    expect(resolveGraphqlOperationName({ query: 'query GetUser { user { id } }', variables: '{}' })).toBeUndefined();
    expect(resolveGraphqlOperationName({ query: '{ user { id } }' })).toBeUndefined();
  });

  it('falls back to the first operation for an unselected multi-operation document', () => {
    expect(resolveGraphqlOperationName({ query: document })).toBe('GetUser');
  });
});
