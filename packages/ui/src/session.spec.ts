import { describe, expect, it } from 'vitest';
import { formatMoney, moneyInput, parseMoney } from './format.js';
import {
  createSessionClient,
  memoryLock,
  type StoredSession,
} from './session-client.js';

const user = { id: 'u1', name: 'Nimal', roles: [] };

function harness(refreshStatus = 200) {
  let saved: StoredSession | undefined = {
    user,
    accessToken: 'old',
    refreshToken: 'r1',
  };
  let refreshes = 0;
  const fetch = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    if (url.endsWith('/auth/refresh')) {
      refreshes++;
      return refreshStatus === 200
        ? Response.json({
            accessToken: 'new',
            accessTokenExpiresAt: '2027-01-01T00:00:00.000Z',
            refreshToken: 'r2',
            refreshTokenExpiresAt: '2027-01-01T00:00:00.000Z',
          })
        : Response.json(
            { error: { code: 'UNAUTHORIZED', message: 'No' } },
            { status: refreshStatus },
          );
    }
    return headers.authorization === 'Bearer new'
      ? Response.json(user)
      : Response.json(
          { error: { code: 'UNAUTHORIZED', message: 'Expired' } },
          { status: 401 },
        );
  }) as unknown as typeof globalThis.fetch;

  const client = createSessionClient({
    baseUrl: 'http://api.test',
    store: { read: () => saved, write: (next) => (saved = next) },
    lock: memoryLock(),
    fetch,
  });
  return { client, saved: () => saved, refreshes: () => refreshes };
}

describe('signed-in requests', () => {
  it('refreshes once when several requests expire together', async () => {
    const { client, refreshes, saved } = harness();

    const results = await Promise.all(
      Array.from({ length: 4 }, () => client.call((api) => api.me())),
    );

    expect(results).toHaveLength(4);
    expect(refreshes()).toBe(1);
    expect(saved()?.refreshToken).toBe('r2');
  });

  it('signs out when the refresh is refused', async () => {
    const { client, saved } = harness(401);

    await expect(client.call((api) => api.me())).rejects.toThrow();
    expect(saved()).toBeUndefined();
  });

  it('keeps the session when the refresh fails for another reason', async () => {
    const { client, saved } = harness(500);

    await expect(client.call((api) => api.me())).rejects.toThrow();
    expect(saved()?.refreshToken).toBe('r1');
  });
});

describe('money', () => {
  it.each([
    ['12', 1200],
    ['12.5', 1250],
    ['0.07', 7],
    ['1650.00', 165_000],
  ])('reads %s', (text, amount) => {
    expect(parseMoney(text)).toBe(amount);
  });

  it.each(['', '-1', '1.234', '1,5', 'abc'])('refuses %j', (text) => {
    expect(parseMoney(text)).toBeUndefined();
  });

  it('writes amounts', () => {
    expect(moneyInput(165_007)).toBe('1650.07');
    expect(formatMoney(165_000, 'LKR')).toMatch(/LKR\s1,650\.00/);
  });
});
