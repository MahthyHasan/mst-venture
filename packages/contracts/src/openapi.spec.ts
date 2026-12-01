import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from './openapi.js';
import { apiRoutes } from './routes.js';

describe('OpenAPI document', () => {
  const document = buildOpenApiDocument();

  it('describes every route under /api/v1', () => {
    // Several methods can share one path.
    const paths = new Set(
      Object.values(apiRoutes).map((route) => `/api/v1${route.path}`),
    );
    expect(Object.keys(document.paths).sort()).toEqual([...paths].sort());
    for (const [operationId, route] of Object.entries(apiRoutes)) {
      expect(document.paths[`/api/v1${route.path}`]).toMatchObject({
        [route.method]: { operationId },
      });
    }
  });

  it('includes response fields taken from the schemas', () => {
    const text = JSON.stringify(document.paths['/api/v1/markets']);

    expect(text).toContain('currencyExponent');
    expect(text).toContain('"enum":["LK","QA"]');
    expect(text).toContain('requestId');
    expect(text).not.toContain('$schema');
  });
});
