import type { z } from 'zod';
import { apiErrorSchema } from './errors.js';
import { API_BASE_PATH, apiRoutes } from './routes.js';

export interface ApiClientOptions {
  /** Address of the API without a path, such as http://localhost:4000. */
  baseUrl: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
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
  ) {
    super(message);
  }
}

type Routes = typeof apiRoutes;
type ResponseOf<Name extends keyof Routes> = z.output<
  Routes[Name]['responses'][200]['schema']
>;

export function createApiClient(options: ApiClientOptions) {
  const send = options.fetch ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');

  async function request<Name extends keyof Routes>(
    name: Name,
  ): Promise<ResponseOf<Name>> {
    const route = apiRoutes[name];
    let response: Response;
    try {
      response = await send(`${base}${API_BASE_PATH}${route.path}`, {
        method: route.method.toUpperCase(),
        headers: { accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
      });
    } catch {
      throw new ApiRequestError('NETWORK_ERROR', 'The API cannot be reached.');
    }

    const body: unknown = await response.json().catch(() => undefined);
    const declared: Record<number, { schema: z.ZodType }> = route.responses;
    const expected = declared[response.status];

    if (expected) {
      const parsed = expected.schema.safeParse(body);
      if (parsed.success) return parsed.data as ResponseOf<Name>;
    }

    const failure = apiErrorSchema.safeParse(body);
    if (!response.ok && failure.success) {
      const { code, message, requestId } = failure.data.error;
      throw new ApiRequestError(code, message, response.status, requestId);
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
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
