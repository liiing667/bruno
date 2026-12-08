import {
  findOperationNode,
  inspectOperationVariablesAst,
  normalizeVariablesText,
  parseGraphqlOperations
} from './multiOperation';

const DOCUMENT = `
  query GetUser($id: ID!, $verbose: Boolean = false) {
    user(id: $id) {
      id
      name
      email @include(if: $verbose)
    }
  }

  mutation CreateUser($name: String!, $email: String!, $age: Int = 30) {
    createUser(input: { name: $name, email: $email, age: $age }) {
      id
      name
      email
      age
    }
  }
`;

describe('GraphQL multi-operation model', () => {
  it('parses operation names, variable types, required flags and defaults', () => {
    const result = parseGraphqlOperations(DOCUMENT);

    expect(result.ok).toBe(true);
    expect(result.operations.map((operation) => operation.name)).toEqual(['GetUser', 'CreateUser']);

    const getUser = result.operations[0];
    expect(getUser.operationType).toBe('query');
    expect(getUser.variableDefinitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'id', typeText: 'ID!', required: true, hasDefault: false }),
        expect.objectContaining({
          name: 'verbose',
          typeText: 'Boolean',
          required: false,
          hasDefault: true,
          defaultValue: false
        })
      ])
    );
    expect(getUser.usedVariableNames).toEqual(expect.arrayContaining(['id', 'verbose']));

    const createUser = result.operations[1];
    expect(createUser.variableDefinitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'name', typeText: 'String!', required: true }),
        expect.objectContaining({ name: 'email', typeText: 'String!', required: true }),
        expect.objectContaining({ name: 'age', typeText: 'Int', hasDefault: true, defaultValue: 30 })
      ])
    );
  });

  it('normalizes object variables to formatted JSON text instead of failing import', () => {
    expect(normalizeVariablesText({ id: 'user-1', nested: { enabled: true } })).toBe(
      JSON.stringify({ id: 'user-1', nested: { enabled: true } }, null, 2)
    );
    expect(normalizeVariablesText('{"id":1}')).toBe('{"id":1}');
    expect(normalizeVariablesText(null)).toBe('');
  });

  it('reports a string where Int is expected and can recover after correction', () => {
    const node = findOperationNode(DOCUMENT, 'CreateUser');
    const invalid = inspectOperationVariablesAst(
      node,
      JSON.stringify({ name: 'Ada', email: 'ada@example.com', age: 'thirty' })
    );

    expect(invalid.ok).toBe(false);
    expect(invalid.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'INVALID_VARIABLE_TYPE', variable: 'age' })
      ])
    );
    expect(invalid.rows.find((row) => row.name === 'age').status).toBe('invalid');

    const fixed = inspectOperationVariablesAst(
      node,
      JSON.stringify({ name: 'Ada', email: 'ada@example.com', age: 36 })
    );
    expect(fixed.ok).toBe(true);
    expect(fixed.errors).toEqual([]);
    expect(fixed.rows.find((row) => row.name === 'age').effectiveValue).toBe(36);
  });

  it('explains missing required values, defaults and draft-only unused variables', () => {
    const node = findOperationNode(DOCUMENT, 'GetUser');
    const inspection = inspectOperationVariablesAst(
      node,
      JSON.stringify({ traceId: 'draft-only' })
    );

    expect(inspection.ok).toBe(false);
    expect(inspection.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'MISSING_REQUIRED_VARIABLE', variable: 'id' })
      ])
    );
    expect(inspection.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'UNDECLARED_VARIABLE', variable: 'traceId' })
      ])
    );

    const verboseRow = inspection.rows.find((row) => row.name === 'verbose');
    expect(verboseRow.status).toBe('default');
    expect(verboseRow.effectiveValue).toBe(false);
  });

  it('warns about declared variables that are not used by the operation', () => {
    const documentWithUnused = `
      query GetUser($id: ID!, $note: String) {
        user(id: $id) { id name }
      }
    `;
    const node = findOperationNode(documentWithUnused, 'GetUser');
    const inspection = inspectOperationVariablesAst(node, JSON.stringify({ id: 'u1' }));

    expect(inspection.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'UNUSED_DECLARED_VARIABLE', variable: 'note' })
      ])
    );
  });

  it('rejects malformed JSON variables', () => {
    const node = findOperationNode(DOCUMENT, 'GetUser');
    const inspection = inspectOperationVariablesAst(node, '{not-json');

    expect(inspection.ok).toBe(false);
    expect(inspection.errors[0].code).toBe('INVALID_JSON');
  });

  it('does not treat Bruno template expressions as static JSON type errors', () => {
    const node = findOperationNode(DOCUMENT, 'GetUser');
    const inspection = inspectOperationVariablesAst(node, JSON.stringify({ id: '{{userId}}', verbose: false }));

    expect(inspection.ok).toBe(true);
    expect(inspection.errors).toEqual([]);
    expect(inspection.warnings[0].code).toBe('BRUNO_TEMPLATE_VARIABLES');
  });
});
