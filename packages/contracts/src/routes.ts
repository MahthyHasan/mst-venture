import type { z } from 'zod';
import {
  authResultSchema,
  loginRequestSchema,
  refreshRequestSchema,
  registerRequestSchema,
  sessionListSchema,
  tokenPairSchema,
  userSchema,
} from './auth.js';
import { healthReportSchema, liveReportSchema } from './health.js';
import { marketListSchema } from './markets.js';

export const API_BASE_PATH = '/api/v1';

export interface RouteContract {
  method: 'get' | 'post' | 'delete';
  /** Path below API_BASE_PATH. Parameters are written as {name}. */
  path: `/${string}`;
  summary: string;
  /** Every route states who may call it. `bearer` needs an access token. */
  access: 'public' | 'bearer';
  body?: z.ZodType;
  /** A response without a schema has no content. */
  responses: Record<number, { description: string; schema?: z.ZodType }>;
}

/**
 * Every API route. The OpenAPI document and the client are built from this
 * list, and API tests check that each entry behaves as described.
 */
export const apiRoutes = {
  healthLive: {
    method: 'get',
    path: '/health/live',
    summary: 'Is the API process running?',
    access: 'public',
    responses: {
      200: { description: 'Running', schema: liveReportSchema },
    },
  },
  health: {
    method: 'get',
    path: '/health',
    summary: 'Can the API serve requests?',
    access: 'public',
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
    access: 'public',
    responses: {
      200: { description: 'Markets', schema: marketListSchema },
    },
  },
  register: {
    method: 'post',
    path: '/auth/register',
    summary: 'Create a customer account and sign in',
    access: 'public',
    body: registerRequestSchema,
    responses: {
      201: { description: 'Account created', schema: authResultSchema },
    },
  },
  login: {
    method: 'post',
    path: '/auth/login',
    summary: 'Sign in with email or phone and password',
    access: 'public',
    body: loginRequestSchema,
    responses: {
      200: { description: 'Signed in', schema: authResultSchema },
    },
  },
  refresh: {
    method: 'post',
    path: '/auth/refresh',
    summary: 'Exchange a refresh token for new tokens',
    access: 'public',
    body: refreshRequestSchema,
    responses: {
      200: { description: 'New tokens', schema: tokenPairSchema },
    },
  },
  logout: {
    method: 'post',
    path: '/auth/logout',
    summary: 'Sign out this session',
    access: 'bearer',
    responses: { 204: { description: 'Signed out' } },
  },
  logoutAll: {
    method: 'post',
    path: '/auth/logout-all',
    summary: 'Sign out every session of this account',
    access: 'bearer',
    responses: { 204: { description: 'Signed out' } },
  },
  me: {
    method: 'get',
    path: '/auth/me',
    summary: 'The signed-in account',
    access: 'bearer',
    responses: { 200: { description: 'Account', schema: userSchema } },
  },
  sessions: {
    method: 'get',
    path: '/auth/sessions',
    summary: 'Active sessions of this account',
    access: 'bearer',
    responses: {
      200: { description: 'Sessions', schema: sessionListSchema },
    },
  },
  revokeSession: {
    method: 'delete',
    path: '/auth/sessions/{id}',
    summary: 'Sign out one of your sessions',
    access: 'bearer',
    responses: { 204: { description: 'Signed out' } },
  },
} as const satisfies Record<string, RouteContract>;
