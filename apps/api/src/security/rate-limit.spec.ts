import {
  MemoryStore,
  RateLimiter,
  RedisStore,
  fingerprint,
  type RateRule,
} from './rate-limit.js';

const rule: RateRule = { name: 'test', limit: 5, windowSeconds: 30 };

describe('rate limiter', () => {
  it('counts in the shared store', async () => {
    const counts = new Map<string, number>();
    const store = new RedisStore({
      incr: async (key) => {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return counts.get(key)!;
      },
      expire: async () => 1,
      ttl: async () => 30,
    });
    const limiter = new RateLimiter(store);

    await limiter.hit(rule, 'a');
    const second = await limiter.hit(rule, 'a');

    expect(second).toEqual({ count: 2, resetSeconds: 30 });
    expect((await limiter.hit(rule, 'b')).count).toBe(1);
  });

  it('gives a counter without an expiry one, so it cannot block forever', async () => {
    const expiries: number[] = [];
    const store = new RedisStore({
      incr: async () => 7,
      expire: async (_key, seconds) => expiries.push(seconds),
      ttl: async () => -1,
    });

    const hit = await new RateLimiter(store).hit(rule, 'a');

    expect(expiries).toEqual([30]);
    expect(hit.resetSeconds).toBe(30);
  });

  it('keeps counting in memory when the shared store fails', async () => {
    const broken = {
      hit: async () => {
        throw new Error('connection refused');
      },
    };
    const limiter = new RateLimiter(broken, new MemoryStore());

    await limiter.hit(rule, 'a');
    const second = await limiter.hit(rule, 'a');

    expect(second.count).toBe(2);
  });

  it('never puts the account name in a key', () => {
    expect(fingerprint('Nimal@Example.com')).toBe(
      fingerprint(' nimal@example.com'),
    );
    expect(fingerprint('nimal@example.com')).not.toContain('nimal');
    expect(fingerprint('nimal@example.com')).toHaveLength(24);
  });
});
