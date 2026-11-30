import type { z } from 'zod';
import { healthReportSchema, liveReportSchema } from './health.js';
import { marketListSchema } from './markets.js';

export const API_BASE_PATH = '/api/v1';

export interface RouteContract {
  method: 'get';
  /** Path below API_BASE_PATH. */
  path: `/${string}`;
  summary: string;
  responses: Record<number, { description: string; schema: z.ZodType }>;
}

/**
 * Every public API route. The OpenAPI document and the client are built from
 * this list, and API tests check that each entry answers as described.
 */
export const apiRoutes = {
  healthLive: {
    method: 'get',
    path: '/health/live',
    summary: 'Is the API process running?',
    responses: {
      200: { description: 'Running', schema: liveReportSchema },
    },
  },
  health: {
    method: 'get',
    path: '/health',
    summary: 'Can the API serve requests?',
    responses: {
      200: { description: 'Ready', schema: healthReportSchema },
      503: {
        description: 'A dependency is down',
        schema: healthReportSchema,
      },
    },
  },
  markets: {
    method: 'get',
    path: '/markets',
    summary: 'List the countries the platform serves',
    responses: {
      200: { description: 'Markets', schema: marketListSchema },
    },
  },
} as const satisfies Record<string, RouteContract>;
