import { z } from 'zod';
import { apiErrorSchema } from './errors.js';
import { API_BASE_PATH, apiRoutes, type RouteContract } from './routes.js';

function jsonContent(schema: z.ZodType) {
  const { $schema: _dialect, ...jsonSchema } = z.toJSONSchema(schema);
  return { 'application/json': { schema: jsonSchema } };
}

export interface OpenApiDocument {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Record<string, unknown>>;
}

/** Builds the OpenAPI description of the API from the route contracts. */
export function buildOpenApiDocument(): OpenApiDocument {
  const routes: [string, RouteContract][] = Object.entries(apiRoutes);

  const paths = Object.fromEntries(
    routes.map(([operationId, route]) => [
      `${API_BASE_PATH}${route.path}`,
      {
        [route.method]: {
          operationId,
          summary: route.summary,
          responses: {
            ...Object.fromEntries(
              Object.entries(route.responses).map(([status, response]) => [
                status,
                {
                  description: response.description,
                  content: jsonContent(response.schema),
                },
              ]),
            ),
            default: {
              description: 'Error',
              content: jsonContent(apiErrorSchema),
            },
          },
        },
      },
    ]),
  );

  return {
    openapi: '3.1.0',
    info: { title: 'MST Venture API', version: '1' },
    paths,
  };
}
