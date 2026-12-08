import { Kind, parse, print, valueFromASTUntyped } from 'graphql';

const BUILT_IN_SCALARS = new Set(['String', 'Int', 'Float', 'Boolean', 'ID']);

const isTemplatePlaceholder = (value) => typeof value === 'string' && value.includes('{{') && value.includes('}}');

const describeTypeNode = (typeNode) => {
  if (!typeNode) {
    return { typeText: '', baseName: '', required: false };
  }

  if (typeNode.kind === Kind.NON_NULL_TYPE) {
    return { ...describeTypeNode(typeNode.type), required: true, typeText: print(typeNode) };
  }

  if (typeNode.kind === Kind.LIST_TYPE) {
    return {
      ...describeTypeNode(typeNode.type),
      list: true,
      typeText: print(typeNode)
    };
  }

  return {
    typeText: print(typeNode),
    baseName: typeNode.name?.value || '',
    required: false,
    list: false
  };
};

const collectVariableNames = (node, names = new Set()) => {
  if (!node || typeof node !== 'object') {
    return names;
  }

  if (node.kind === Kind.VARIABLE && node.name?.value) {
    names.add(node.name.value);
  }

  Object.values(node).forEach((value) => {
    if (Array.isArray(value)) {
      value.forEach((child) => collectVariableNames(child, names));
    } else if (value && typeof value === 'object' && value.kind) {
      collectVariableNames(value, names);
    }
  });

  return names;
};

/**
 * Parse a GraphQL document and return its operations with the variable metadata
 * needed by the import preview and request editor.
 */
export const parseGraphqlOperations = (query = '') => {
  if (!query || !String(query).trim()) {
    return { ok: false, operations: [], error: { message: 'GraphQL query is empty' } };
  }

  try {
    const document = parse(String(query), { noLocation: true });
    const operations = document.definitions
      .filter((definition) => definition.kind === Kind.OPERATION_DEFINITION)
      .map((operation) => {
        const variableDefinitions = (operation.variableDefinitions || []).map((definition) => {
          const type = describeTypeNode(definition.type);
          const hasDefault = Boolean(definition.defaultValue);

          return {
            name: definition.variable.name.value,
            typeText: type.typeText,
            baseType: type.baseName,
            required: Boolean(type.required),
            list: Boolean(type.list),
            hasDefault,
            defaultValue: hasDefault ? valueFromASTUntyped(definition.defaultValue) : undefined
          };
        });

        const usedVariables = collectVariableNames(operation.selectionSet);
        (operation.directives || []).forEach((directive) => collectVariableNames(directive, usedVariables));

        return {
          name: operation.name?.value || '',
          operationType: operation.operation,
          variableDefinitions,
          usedVariableNames: [...usedVariables]
        };
      });

    if (operations.length === 0) {
      return { ok: false, operations: [], error: { message: 'No GraphQL operation was found in the document' } };
    }

    return { ok: true, operations, error: null };
  } catch (error) {
    return {
      ok: false,
      operations: [],
      error: { message: error.message || 'Invalid GraphQL document' }
    };
  }
};

/**
 * Object-valued variables are valid in imported collections and must be normalized
 * to the JSON-text representation used by Bruno's editor and request model.
 */
export const normalizeVariablesText = (variables) => {
  if (variables === null || variables === undefined) {
    return '';
  }

  if (typeof variables === 'string') {
    return variables;
  }

  if (typeof variables === 'object') {
    try {
      return JSON.stringify(variables, null, 2);
    } catch {
      return String(variables);
    }
  }

  return String(variables);
};

export const parseVariablesObject = (variablesText = '') => {
  const text = String(variablesText || '').trim();
  if (!text) {
    return { ok: true, value: {}, error: null };
  }

  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, value: null, error: 'GraphQL variables must be a JSON object' };
    }
    return { ok: true, value, error: null };
  } catch (error) {
    return { ok: false, value: null, error: error.message || 'Invalid JSON variables' };
  }
};

const validateScalarValue = (value, typeName, path) => {
  if (isTemplatePlaceholder(value)) {
    return null;
  }

  switch (typeName) {
    case 'String':
      return typeof value === 'string' ? null : `${path} must be a string (expected String)`;
    case 'Int': {
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        return `${path} must be an integer (expected Int)`;
      }
      if (value < -2147483648 || value > 2147483647) {
        return `${path} is outside the GraphQL Int range`;
      }
      return null;
    }
    case 'Float':
      return typeof value === 'number' && Number.isFinite(value)
        ? null
        : `${path} must be a finite number (expected Float)`;
    case 'Boolean':
      return typeof value === 'boolean' ? null : `${path} must be a boolean (expected Boolean)`;
    case 'ID':
      return typeof value === 'string' || typeof value === 'number'
        ? null
        : `${path} must be an ID string or number`;
    default:
      // Custom input, enum and scalar types are not available without a schema.
      // Wrapper/null/list structure is still checked by validateValueAgainstType.
      return null;
  }
};

const validateValueAgainstTypeNode = (value, typeNode, path = '$') => {
  if (!typeNode) {
    return null;
  }

  if (typeNode.kind === Kind.NON_NULL_TYPE) {
    if (value === null || value === undefined) {
      return `${path} is required and must not be null`;
    }
    return validateValueAgainstTypeNode(value, typeNode.type, path);
  }

  if (typeNode.kind === Kind.LIST_TYPE) {
    if (!Array.isArray(value)) {
      return `${path} must be an array (expected ${print(typeNode)})`;
    }
    for (let index = 0; index < value.length; index += 1) {
      const error = validateValueAgainstTypeNode(value[index], typeNode.type, `${path}[${index}]`);
      if (error) {
        return error;
      }
    }
    return null;
  }

  const typeName = typeNode.name?.value || '';
  if (BUILT_IN_SCALARS.has(typeName)) {
    return validateScalarValue(value, typeName, path);
  }

  return null;
};

/**
 * Explain a variables draft relative to one selected operation.
 *
 * Pass the raw GraphQL operation AST node for full scalar/list/null validation.
 * The parsed metadata returned by parseGraphqlOperations is accepted for JSON
 * and variable-presence reporting without schema-aware type coercion.
 */
export const inspectOperationVariables = (operation, variablesText = '') => {
  if (operation?.kind === Kind.OPERATION_DEFINITION) {
    return inspectOperationVariablesAst(operation, variablesText);
  }

  const parsed = parseVariablesObject(variablesText);
  if (!parsed.ok) {
    return {
      ok: false,
      errors: [{ code: 'INVALID_JSON', message: parsed.error, path: '$' }],
      warnings: [],
      rows: [],
      values: {},
      unusedDraftVariables: []
    };
  }

  const values = parsed.value;
  const definitions = operation?.variableDefinitions || [];
  const declaredNames = new Set(definitions.map((variable) => variable.name));
  const usedNames = new Set(operation?.usedVariableNames || []);
  const errors = [];
  const warnings = [];
  const rows = definitions.map((definition) => {
    const hasProvidedValue = Object.prototype.hasOwnProperty.call(values, definition.name);
    const providedValue = values[definition.name];
    const effectiveValue = hasProvidedValue ? providedValue : definition.defaultValue;
    if (!hasProvidedValue && definition.hasDefault) {
      // Defaults are explained in the returned row below.
    } else if (!hasProvidedValue && definition.required) {
      errors.push({
        code: 'MISSING_REQUIRED_VARIABLE',
        message: `Required variable $${definition.name} is missing`,
        variable: definition.name,
        path: `$.${definition.name}`
      });
    }

    return {
      name: definition.name,
      typeText: definition.typeText,
      required: definition.required,
      hasDefault: definition.hasDefault,
      defaultValue: definition.defaultValue,
      provided: hasProvidedValue,
      value: providedValue,
      effectiveValue,
      used: usedNames.has(definition.name),
      status: !hasProvidedValue && definition.required ? 'missing'
        : !hasProvidedValue && definition.hasDefault ? 'default'
        : 'ok',
      message: !hasProvidedValue && definition.hasDefault
        ? `Using default ${JSON.stringify(definition.defaultValue)}`
        : !hasProvidedValue && definition.required
          ? `Required variable $${definition.name} is missing`
          : ''
    };
  });

  const unusedDraftVariables = Object.keys(values).filter((name) => !declaredNames.has(name));
  unusedDraftVariables.forEach((name) => {
    warnings.push({
      code: 'UNDECLARED_VARIABLE',
      message: `"${name}" is not declared by ${operation?.name || 'the selected operation'} and will be ignored by GraphQL validation`,
      variable: name,
      path: `$.${name}`
    });
  });

  definitions.forEach((definition) => {
    if (!usedNames.has(definition.name)) {
      warnings.push({
        code: 'UNUSED_DECLARED_VARIABLE',
        message: `$${definition.name} is declared but not used in ${operation?.name || 'the selected operation'}`,
        variable: definition.name
      });
    }
  });

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    rows,
    values,
    unusedDraftVariables
  };
};

export const inspectOperationVariablesAst = (operationNode, variablesText = '') => {
  if (typeof variablesText === 'string' && variablesText.includes('{{') && variablesText.includes('}}')) {
    return {
      ok: true,
      errors: [],
      warnings: [
        {
          code: 'BRUNO_TEMPLATE_VARIABLES',
          message: 'Variables contain Bruno expressions; their runtime types are interpreted after interpolation.'
        }
      ],
      rows: [],
      values: {},
      unusedDraftVariables: []
    };
  }

  const parsed = parseVariablesObject(variablesText);
  if (!parsed.ok) {
    return inspectOperationVariables(
      { variableDefinitions: [], usedVariableNames: [], name: operationNode?.name?.value || '' },
      variablesText
    );
  }

  const values = parsed.value;
  const errors = [];
  const warnings = [];
  const rows = [];
  const definitions = operationNode?.variableDefinitions || [];
  const declaredNames = new Set(definitions.map((definition) => definition.variable.name.value));
  const usedNames = collectVariableNames(operationNode?.selectionSet);
  (operationNode?.directives || []).forEach((directive) => collectVariableNames(directive, usedNames));

  definitions.forEach((definition) => {
    const name = definition.variable.name.value;
    const hasProvidedValue = Object.prototype.hasOwnProperty.call(values, name);
    const providedValue = values[name];
    const defaultValue = definition.defaultValue ? valueFromASTUntyped(definition.defaultValue) : undefined;
    const effectiveValue = hasProvidedValue ? providedValue : defaultValue;
    const required = definition.type.kind === Kind.NON_NULL_TYPE;

    if (!hasProvidedValue && required && !definition.defaultValue) {
      errors.push({
        code: 'MISSING_REQUIRED_VARIABLE',
        message: `Required variable $${name} (${print(definition.type)}) is missing`,
        variable: name,
        path: `$.${name}`
      });
    }

    const typeError = validateValueAgainstTypeNode(effectiveValue, definition.type, `$.${name}`);
    if (typeError) {
      errors.push({
        code: 'INVALID_VARIABLE_TYPE',
        message: typeError,
        variable: name,
        path: `$.${name}`
      });
    }

    if (!usedNames.has(name)) {
      warnings.push({
        code: 'UNUSED_DECLARED_VARIABLE',
        message: `$${name} is declared but not used in ${operationNode?.name?.value || 'the selected operation'}`,
        variable: name
      });
    }

    rows.push({
      name,
      typeText: print(definition.type),
      required,
      hasDefault: Boolean(definition.defaultValue),
      defaultValue,
      provided: hasProvidedValue,
      value: providedValue,
      effectiveValue,
      used: usedNames.has(name),
      status: typeError ? 'invalid' : !hasProvidedValue && definition.defaultValue ? 'default' : hasProvidedValue ? 'ok' : 'missing',
      message: typeError || (!hasProvidedValue && definition.defaultValue ? `Using default ${JSON.stringify(defaultValue)}` : '')
    });
  });

  Object.keys(values).filter((name) => !declaredNames.has(name)).forEach((name) => {
    warnings.push({
      code: 'UNDECLARED_VARIABLE',
      message: `"${name}" is not declared by ${operationNode?.name?.value || 'the selected operation'}`,
      variable: name,
      path: `$.${name}`
    });
  });

  return { ok: errors.length === 0, errors, warnings, rows, values, unusedDraftVariables: Object.keys(values).filter((name) => !declaredNames.has(name)) };
};

export const findOperationNode = (query, operationName) => {
  try {
    const document = parse(String(query || ''), { noLocation: true });
    return document.definitions.find(
      (definition) => definition.kind === Kind.OPERATION_DEFINITION
        && (operationName ? definition.name?.value === operationName : true)
    ) || null;
  } catch {
    return null;
  }
};

export const getOperationDraftMap = (graphqlBody = {}, operations = []) => {
  const storedDrafts = graphqlBody.variableDrafts && typeof graphqlBody.variableDrafts === 'object'
    ? graphqlBody.variableDrafts
    : {};
  const map = { ...storedDrafts };

  operations.forEach((operation) => {
    if (!Object.prototype.hasOwnProperty.call(map, operation.name)) {
      map[operation.name] = operation.name === graphqlBody.operationName
        ? (graphqlBody.variables || '')
        : '';
    }
  });

  return map;
};
