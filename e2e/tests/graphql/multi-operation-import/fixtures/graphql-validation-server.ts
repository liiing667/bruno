import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as fs from 'node:fs/promises';

export interface RecordedGraphqlRequest {
  receivedAt: string;
  operationName: string | null;
  query: string;
  variables: Record<string, unknown>;
  rawBody: string;
}

export interface GraphqlValidationServer {
  url: string;
  requests: RecordedGraphqlRequest[];
  close: () => Promise<void>;
}

const json = (res: any, statusCode: number, payload: unknown) => {
  res.writeHead(statusCode, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
};

const validateVariables = (operationName: string, variables: Record<string, unknown>): string | null => {
  if (operationName === 'GetUser') {
    if (typeof variables.id !== 'string' && typeof variables.id !== 'number') {
      return 'GetUser requires string or number variable id';
    }
    return null;
  }

  if (operationName === 'CreateUser') {
    if (typeof variables.name !== 'string') {
      return 'CreateUser requires string variable name';
    }
    if (typeof variables.email !== 'string') {
      return 'CreateUser requires string variable email';
    }
    if (variables.age !== undefined && typeof variables.age !== 'number') {
      return `CreateUser variable age must be a number, received ${typeof variables.age}`;
    }
    return null;
  }

  return `Unknown operation ${operationName}`;
};

export const startGraphqlValidationServer = async (logPath?: string): Promise<GraphqlValidationServer> => {
  const requests: RecordedGraphqlRequest[] = [];

  const server: Server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/__requests') {
      json(res, 200, requests);
      return;
    }

    if (req.method === 'GET' && req.url === '/ping') {
      json(res, 200, { ok: true });
      return;
    }

    if (req.method !== 'POST' || !req.url?.startsWith('/graphql')) {
      json(res, 404, { errors: [{ message: 'Not found' }] });
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', async () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let body: { query?: string; operationName?: string; variables?: Record<string, unknown> };

      try {
        body = JSON.parse(rawBody);
      } catch {
        json(res, 400, { errors: [{ message: 'Request body is not valid JSON' }] });
        return;
      }

      const operationName = body.operationName || null;
      const variables = body.variables && typeof body.variables === 'object' ? body.variables : {};
      const validationError = operationName ? validateVariables(operationName, variables) : 'operationName is required';

      const recorded: RecordedGraphqlRequest = {
        receivedAt: new Date().toISOString(),
        operationName,
        query: body.query || '',
        variables,
        rawBody
      };
      requests.push(recorded);

      if (logPath) {
        await fs.writeFile(logPath, JSON.stringify(requests, null, 2)).catch(() => undefined);
      }

      if (validationError) {
        json(res, 400, { errors: [{ message: validationError }] });
        return;
      }

      if (operationName === 'GetUser') {
        json(res, 200, {
          data: {
            user: {
              id: variables.id,
              name: 'Ada Lovelace',
              email: variables.verbose ? 'ada@example.com' : null,
              age: 36
            }
          }
        });
        return;
      }

      json(res, 200, {
        data: {
          createUser: {
            id: 'user-created-1',
            name: variables.name,
            email: variables.email,
            age: variables.age ?? 30
          }
        }
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}/graphql`;

  return {
    url,
    requests,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
};
