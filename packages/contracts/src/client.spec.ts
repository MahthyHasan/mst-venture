import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError, createApiClient } from './client.js';

const market = {
  countryCode: 'LK',
  name: 'Sri Lanka',
  currency: 'LKR',
  currencyExponent: 2,
  timeZone: 'Asia/Colombo',
  isEnabled: false,
};

function clientReturning(status: number, body: unknown) {
  const fetch = vi.fn(async () => Response.json(body, { status }));
  const client = createApiClient({ baseUrl: 'http://api.test/', fetch });
  return { client, fetch };
}

describe('API client', () => {
  it('calls the versioned route and returns typed data', async () => {
    const { client, fetch } = clientReturning(200, { markets: [market] });

    await expect(client.markets()).resolves.toEqual({ markets: [market] });
    expect(fetch).toHaveBeenCalledWith(
      'http://api.test/api/v1/markets',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('returns a health report sent with status 503', async () => {
    const report = { status: 'error', checks: { redis: { status: 'down' } } };
    const { client } = clientReturning(503, report);

    await expect(client.health()).resolves.toEqual(report);
  });

  it('passes on the API error code and request ID', async () => {
    const { client } = clientReturning(404, {
      error: { code: 'NOT_FOUND', message: 'Missing', requestId: 'r1' },
    });

    await expect(client.markets()).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      requestId: 'r1',
    });
  });

  it('rejects data that does not match the contract', async () => {
    const { client } = clientReturning(200, {
      markets: [{ ...market, currency: 'USD' }],
    });

    await expect(client.markets()).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('reports an unreachable API', async () => {
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });

    await expect(client.markets()).rejects.toThrow(ApiRequestError);
    await expect(client.markets()).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });
  });
});
