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
import {
  advanceRequestSchema,
  areaListSchema,
  assignRequestSchema,
  buyerOrderListSchema,
  buyerOrderSchema,
  checkoutRequestSchema,
  completeDeliveryRequestSchema,
  driverListSchema,
  failDeliveryRequestSchema,
  orderListSchema,
  orderSchema,
  productListSchema,
  quoteRequestSchema,
  quoteSchema,
  stockItemSchema,
  stockListSchema,
  stockUpdateRequestSchema,
} from './commerce.js';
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
  areas: {
    method: 'get',
    path: '/markets/{country}/areas',
    summary: 'Delivery areas of a market',
    access: 'public',
    responses: { 200: { description: 'OK', schema: areaListSchema } },
  },
  products: {
    method: 'get',
    path: '/markets/{country}/products',
    summary: 'Products sold in a market',
    access: 'public',
    responses: { 200: { description: 'OK', schema: productListSchema } },
  },
  quote: {
    method: 'post',
    path: '/markets/{country}/quote',
    summary: 'Price a cart for a destination',
    access: 'public',
    body: quoteRequestSchema,
    responses: { 200: { description: 'OK', schema: quoteSchema } },
  },
  checkout: {
    method: 'post',
    path: '/orders',
    summary: 'Place an order',
    access: 'bearer',
    body: checkoutRequestSchema,
    responses: { 201: { description: 'OK', schema: buyerOrderSchema } },
  },
  myOrders: {
    method: 'get',
    path: '/orders',
    summary: 'Your orders',
    access: 'bearer',
    responses: { 200: { description: 'OK', schema: buyerOrderListSchema } },
  },
  cancelOrder: {
    method: 'post',
    path: '/orders/{id}/cancel',
    summary: 'Cancel your order',
    access: 'bearer',
    responses: { 200: { description: 'OK', schema: buyerOrderSchema } },
  },
  staffOrders: {
    method: 'get',
    path: '/staff/orders',
    summary: 'Orders in your countries',
    access: 'bearer',
    responses: { 200: { description: 'OK', schema: orderListSchema } },
  },
  advanceOrder: {
    method: 'post',
    path: '/staff/orders/{id}/advance',
    summary: 'Move an order through the warehouse',
    access: 'bearer',
    body: advanceRequestSchema,
    responses: { 200: { description: 'OK', schema: orderSchema } },
  },
  assignDriver: {
    method: 'post',
    path: '/staff/orders/{id}/assign',
    summary: 'Assign a driver',
    access: 'bearer',
    body: assignRequestSchema,
    responses: { 200: { description: 'OK', schema: orderSchema } },
  },
  redispatchOrder: {
    method: 'post',
    path: '/staff/orders/{id}/redispatch',
    summary: 'Return a failed delivery to dispatch',
    access: 'bearer',
    responses: { 200: { description: 'OK', schema: orderSchema } },
  },
  drivers: {
    method: 'get',
    path: '/staff/drivers',
    summary: 'Drivers in your countries',
    access: 'bearer',
    responses: { 200: { description: 'OK', schema: driverListSchema } },
  },
  stock: {
    method: 'get',
    path: '/staff/stock',
    summary: 'Prices and stock in your countries',
    access: 'bearer',
    responses: { 200: { description: 'OK', schema: stockListSchema } },
  },
  updateStock: {
    method: 'post',
    path: '/staff/stock/{id}',
    summary: 'Change price, availability or stock',
    access: 'bearer',
    body: stockUpdateRequestSchema,
    responses: { 200: { description: 'OK', schema: stockItemSchema } },
  },
  driverJobs: {
    method: 'get',
    path: '/driver/jobs',
    summary: 'Your deliveries',
    access: 'bearer',
    responses: { 200: { description: 'OK', schema: orderListSchema } },
  },
  startDelivery: {
    method: 'post',
    path: '/driver/jobs/{id}/start',
    summary: 'Start a delivery',
    access: 'bearer',
    responses: { 200: { description: 'OK', schema: orderSchema } },
  },
  completeDelivery: {
    method: 'post',
    path: '/driver/jobs/{id}/complete',
    summary: 'Complete with the delivery code',
    access: 'bearer',
    body: completeDeliveryRequestSchema,
    responses: { 200: { description: 'OK', schema: orderSchema } },
  },
  failDelivery: {
    method: 'post',
    path: '/driver/jobs/{id}/fail',
    summary: 'Report a failed delivery',
    access: 'bearer',
    body: failDeliveryRequestSchema,
    responses: { 200: { description: 'OK', schema: orderSchema } },
  },
} as const satisfies Record<string, RouteContract>;
