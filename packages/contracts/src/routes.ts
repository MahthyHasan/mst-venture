import type { z } from 'zod';
import {
  addressInputSchema,
  addressListSchema,
  addressSchema,
  contactMessageListSchema,
  contactRequestSchema,
  forgotPasswordRequestSchema,
  forgotPasswordResultSchema,
  receivedSchema,
  resetPasswordRequestSchema,
  verifyResetCodeRequestSchema,
  verifyResetCodeResultSchema,
} from './account.js';
import { auditListSchema } from './audit.js';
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
  createProductRequestSchema,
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
  updateProductRequestSchema,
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
  /** The body is a file in a multipart form, field name `file`. */
  upload?: boolean;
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
  audit: {
    method: 'get',
    path: '/staff/audit',
    summary: 'Recent activity in your countries',
    access: 'bearer',
    responses: { 200: { description: 'OK', schema: auditListSchema } },
  },
  createProduct: {
    method: 'post',
    path: '/staff/products',
    summary: 'Add a new product to your countries',
    access: 'bearer',
    body: createProductRequestSchema,
    responses: { 201: { description: 'OK', schema: stockListSchema } },
  },
  updateProduct: {
    method: 'post',
    path: '/staff/products/{id}',
    summary: 'Change shared product details (group admin only)',
    access: 'bearer',
    body: updateProductRequestSchema,
    responses: { 200: { description: 'OK', schema: stockListSchema } },
  },
  uploadProductImage: {
    method: 'post',
    path: '/staff/products/{id}/image',
    summary: 'Set the photo of a product (JPEG, PNG or WebP, up to 3 MB)',
    access: 'bearer',
    upload: true,
    responses: { 200: { description: 'OK', schema: stockListSchema } },
  },
  media: {
    method: 'get',
    path: '/media/{key}',
    summary: 'A product photo',
    access: 'public',
    responses: { 200: { description: 'The image' } },
  },
  addresses: {
    method: 'get',
    path: '/addresses',
    summary: 'Your saved delivery addresses',
    access: 'bearer',
    responses: { 200: { description: 'OK', schema: addressListSchema } },
  },
  createAddress: {
    method: 'post',
    path: '/addresses',
    summary: 'Save a delivery address',
    access: 'bearer',
    body: addressInputSchema,
    responses: { 201: { description: 'OK', schema: addressSchema } },
  },
  updateAddress: {
    method: 'post',
    path: '/addresses/{id}',
    summary: 'Change a saved address',
    access: 'bearer',
    body: addressInputSchema,
    responses: { 200: { description: 'OK', schema: addressSchema } },
  },
  deleteAddress: {
    method: 'delete',
    path: '/addresses/{id}',
    summary: 'Remove a saved address',
    access: 'bearer',
    responses: { 204: { description: 'Removed' } },
  },
  contact: {
    method: 'post',
    path: '/contact',
    summary: 'Send a message to the team',
    access: 'public',
    body: contactRequestSchema,
    responses: { 201: { description: 'OK', schema: receivedSchema } },
  },
  messages: {
    method: 'get',
    path: '/staff/messages',
    summary: 'Messages from the contact form (group admin)',
    access: 'bearer',
    responses: { 200: { description: 'OK', schema: contactMessageListSchema } },
  },
  forgotPassword: {
    method: 'post',
    path: '/auth/password/forgot',
    summary: 'Send a password reset code',
    access: 'public',
    body: forgotPasswordRequestSchema,
    responses: {
      202: { description: 'OK', schema: forgotPasswordResultSchema },
    },
  },
  verifyResetCode: {
    method: 'post',
    path: '/auth/password/verify',
    summary: 'Check a reset code',
    access: 'public',
    body: verifyResetCodeRequestSchema,
    responses: {
      200: { description: 'OK', schema: verifyResetCodeResultSchema },
    },
  },
  resetPassword: {
    method: 'post',
    path: '/auth/password/reset',
    summary: 'Choose a new password',
    access: 'public',
    body: resetPasswordRequestSchema,
    responses: { 204: { description: 'Password changed' } },
  },
} as const satisfies Record<string, RouteContract>;
