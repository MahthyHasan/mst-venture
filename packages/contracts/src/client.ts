import type { z } from 'zod';
import type { LoginRequest, RegisterRequest } from './auth.js';
import type {
  AdvanceRequest,
  CheckoutRequest,
  CompleteDeliveryRequest,
  QuoteRequest,
  StockUpdateRequest,
} from './commerce.js';
import type { CountryCode } from './markets.js';
import { apiErrorSchema } from './errors.js';
import { API_BASE_PATH, apiRoutes, type RouteContract } from './routes.js';

export interface ApiClientOptions {
  /** Address of the API without a path, such as http://localhost:4000. */
  baseUrl: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Returns the current access token for routes that need one. */
  getAccessToken?: () => string | undefined | Promise<string | undefined>;
}

/** A request that did not produce a usable response. */
export class ApiRequestError extends Error {
  override readonly name = 'ApiRequestError';

  constructor(
    /** The API error code, or NETWORK_ERROR or INVALID_RESPONSE. */
    readonly code: string,
    message: string,
    readonly status?: number,
    readonly requestId?: string,
    readonly details?: string[],
  ) {
    super(message);
  }
}

type Routes = typeof apiRoutes;
type SuccessOf<Responses> = Responses extends {
  200: { schema: infer Schema extends z.ZodType };
}
  ? z.output<Schema>
  : Responses extends { 201: { schema: infer Schema extends z.ZodType } }
    ? z.output<Schema>
    : void;
type ResponseOf<Name extends keyof Routes> = SuccessOf<
  Routes[Name]['responses']
>;

export function createApiClient(options: ApiClientOptions) {
  const send = options.fetch ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');

  async function request<Name extends keyof Routes>(
    name: Name,
    input: { body?: unknown; params?: Record<string, string> } = {},
  ): Promise<ResponseOf<Name>> {
    const route: RouteContract = apiRoutes[name];
    const path = route.path.replace(/\{(\w+)\}/g, (_, key: string) =>
      encodeURIComponent(input.params?.[key] ?? ''),
    );
    const headers: Record<string, string> = { accept: 'application/json' };
    if (input.body !== undefined) headers['content-type'] = 'application/json';
    if (route.access === 'bearer') {
      const token = await options.getAccessToken?.();
      if (token) headers.authorization = `Bearer ${token}`;
    }

    let response: Response;
    try {
      response = await send(`${base}${API_BASE_PATH}${path}`, {
        method: route.method.toUpperCase(),
        headers,
        body: input.body === undefined ? undefined : JSON.stringify(input.body),
        cache: 'no-store',
        signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
      });
    } catch {
      throw new ApiRequestError('NETWORK_ERROR', 'The API cannot be reached.');
    }

    const expected = route.responses[response.status];
    if (expected && !expected.schema) return undefined as ResponseOf<Name>;

    const body: unknown = await response.json().catch(() => undefined);
    if (expected?.schema) {
      const parsed = expected.schema.safeParse(body);
      if (parsed.success) return parsed.data as ResponseOf<Name>;
    }

    const failure = apiErrorSchema.safeParse(body);
    if (!response.ok && failure.success) {
      const { code, message, requestId, details } = failure.data.error;
      throw new ApiRequestError(
        code,
        message,
        response.status,
        requestId,
        details,
      );
    }
    throw new ApiRequestError(
      'INVALID_RESPONSE',
      'The API sent an unexpected response.',
      response.status,
    );
  }

  return {
    healthLive: () => request('healthLive'),
    /** Resolves for a 503 too; read `status` in the report. */
    health: () => request('health'),
    markets: () => request('markets'),
    register: (body: RegisterRequest) => request('register', { body }),
    login: (body: LoginRequest) => request('login', { body }),
    refresh: (refreshToken: string) =>
      request('refresh', { body: { refreshToken } }),
    logout: () => request('logout'),
    logoutAll: () => request('logoutAll'),
    me: () => request('me'),
    sessions: () => request('sessions'),
    revokeSession: (id: string) => request('revokeSession', { params: { id } }),
    areas: (country: CountryCode) => request('areas', { params: { country } }),
    products: (country: CountryCode) =>
      request('products', { params: { country } }),
    quote: (country: CountryCode, body: QuoteRequest) =>
      request('quote', { params: { country }, body }),
    checkout: (body: CheckoutRequest) => request('checkout', { body }),
    myOrders: () => request('myOrders'),
    cancelOrder: (id: string) => request('cancelOrder', { params: { id } }),
    staffOrders: () => request('staffOrders'),
    advanceOrder: (id: string, to: AdvanceRequest['to']) =>
      request('advanceOrder', { params: { id }, body: { to } }),
    assignDriver: (id: string, driverId: string) =>
      request('assignDriver', { params: { id }, body: { driverId } }),
    redispatchOrder: (id: string) =>
      request('redispatchOrder', { params: { id } }),
    drivers: () => request('drivers'),
    stock: () => request('stock'),
    updateStock: (id: string, body: StockUpdateRequest) =>
      request('updateStock', { params: { id }, body }),
    driverJobs: () => request('driverJobs'),
    startDelivery: (id: string) => request('startDelivery', { params: { id } }),
    completeDelivery: (id: string, body: CompleteDeliveryRequest) =>
      request('completeDelivery', { params: { id }, body }),
    failDelivery: (id: string, reason: string) =>
      request('failDelivery', { params: { id }, body: { reason } }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
