import { z } from 'zod';
import { apiErrorSchema } from './errors.js';
import { API_BASE_PATH, apiRoutes, type RouteContract } from './routes.js';

function jsonContent(schema: z.ZodType, io: 'input' | 'output' = 'output') {
  const { $schema: _dialect, ...jsonSchema } = z.toJSONSchema(schema, { io });
  return { 'application/json': { schema: jsonSchema } };
}

export interface OpenApiDocument {
  openapi: string;
  info: { title: string; version: string };
  components: Record<string, unknown>;
  paths: Record<string, Record<string, unknown>>;
}

function operation(operationId: string, route: RouteContract) {
  const parameters = [...route.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
    name,
    in: 'path',
    required: true,
    schema: { type: 'string' },
  }));

  return {
    operationId,
    summary: route.summary,
    ...(route.access === 'bearer' && { security: [{ bearer: [] }] }),
    ...(parameters.length > 0 && { parameters }),
    ...(route.upload && {
      requestBody: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: {
              type: 'object',
              required: ['file'],
              properties: { file: { type: 'string', format: 'binary' } },
            },
          },
        },
      },
    }),
    ...(route.body && {
      requestBody: {
        required: true,
        // Request schemas are described as the client sends them.
        content: jsonContent(route.body, 'input'),
      },
    }),
    responses: {
      ...Object.fromEntries(
        Object.entries(route.responses).map(([status, response]) => [
          status,
          {
            description: response.description,
            ...(response.schema && { content: jsonContent(response.schema) }),
          },
        ]),
      ),
      default: { description: 'Error', content: jsonContent(apiErrorSchema) },
    },
  };
}

/** Builds the OpenAPI description of the API from the route contracts. */
export function buildOpenApiDocument(): OpenApiDocument {
  const paths: OpenApiDocument['paths'] = {};
  const routes: [string, RouteContract][] = Object.entries(apiRoutes);

  for (const [operationId, route] of routes) {
    const path = `${API_BASE_PATH}${route.path}`;
    paths[path] = {
      ...paths[path],
      [route.method]: operation(operationId, route),
    };
  }

  return {
    openapi: '3.1.0',
    info: { title: 'MST Venture API', version: '1' },
    components: {
      securitySchemes: {
        bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
    },
    paths,
  };
}
