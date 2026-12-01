import { createHash } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';

export interface RateRule {
  /** Names the counter, so different rules never share one. */
  name: string;
  limit: number;
  windowSeconds: number;
  /** What the limit counts: the caller's address, or the account they name. */
  by?: 'ip' | 'identifier';
}

export interface Hit {
  count: number;
  /** Seconds until the counter starts again. */
  resetSeconds: number;
}

export interface RateLimitStore {
  hit(key: string, windowSeconds: number): Promise<Hit>;
}

/** Counters kept in this process. Also the fallback when Redis is down. */
export class MemoryStore implements RateLimitStore {
  private readonly windows = new Map<
    string,
    { count: number; resetsAt: number }
  >();

  constructor(private readonly now: () => number = Date.now) {}

  hit(key: string, windowSeconds: number): Promise<Hit> {
    const now = this.now();
    let entry = this.windows.get(key);
    if (!entry || entry.resetsAt <= now) {
      entry = { count: 0, resetsAt: now + windowSeconds * 1000 };
      this.windows.set(key, entry);
    }
    entry.count += 1;
    // Stops the map growing without limit.
    if (this.windows.size > 10_000) this.sweep(now);
    return Promise.resolve({
      count: entry.count,
      resetSeconds: Math.max(1, Math.ceil((entry.resetsAt - now) / 1000)),
    });
  }

  private sweep(now: number) {
    for (const [key, entry] of this.windows) {
      if (entry.resetsAt <= now) this.windows.delete(key);
    }
  }
}

/** The part of the Redis client that the limiter needs. */
export interface CounterRedis {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  ttl(key: string): Promise<number>;
}

/** Counters shared by every API instance. */
export class RedisStore implements RateLimitStore {
  constructor(private readonly redis: CounterRedis) {}

  async hit(key: string, windowSeconds: number): Promise<Hit> {
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, windowSeconds);
    let resetSeconds = await this.redis.ttl(key);
    if (resetSeconds < 0) {
      // A counter that lost its expiry would block forever.
      await this.redis.expire(key, windowSeconds);
      resetSeconds = windowSeconds;
    }
    return { count, resetSeconds };
  }
}

@Injectable()
export class RateLimiter {
  private readonly logger = new Logger(RateLimiter.name);
  private degraded = false;

  constructor(
    private readonly store: RateLimitStore,
    private readonly fallback: RateLimitStore = new MemoryStore(),
  ) {}

  /**
   * Counts one attempt. If the shared store fails, this process keeps counting
   * on its own, so limits still apply (per instance) instead of disappearing.
   */
  async hit(rule: RateRule, subject: string): Promise<Hit> {
    const key = `rl:${rule.name}:${subject}`;
    try {
      const result = await this.store.hit(key, rule.windowSeconds);
      this.degraded = false;
      return result;
    } catch (error) {
      if (!this.degraded) {
        this.logger.warn(
          `Rate limit store failed, counting in memory: ${(error as Error).message}`,
        );
      }
      this.degraded = true;
      return this.fallback.hit(key, rule.windowSeconds);
    }
  }
}

export const RATE_RULES = Symbol('RATE_RULES');

/** Limits how often a route can be called. Can be used more than once. */
export const RateLimit =
  (rule: RateRule): MethodDecorator =>
  (_target, _key, descriptor) => {
    const handler = descriptor.value as object;
    const existing: RateRule[] = Reflect.getMetadata(RATE_RULES, handler) ?? [];
    Reflect.defineMetadata(RATE_RULES, [...existing, rule], handler);
    return descriptor;
  };

/** Every route gets this generous limit unless it asks for more. */
export const DEFAULT_RULE: RateRule = {
  name: 'all',
  limit: 600,
  windowSeconds: 60,
};

/** A short fingerprint, so Redis never holds an email address or phone. */
export const fingerprint = (value: string): string =>
  createHash('sha256')
    .update(value.trim().toLowerCase())
    .digest('hex')
    .slice(0, 24);

function namedAccount(request: Request): string | undefined {
  const body: unknown = request.body;
  if (typeof body !== 'object' || body === null) return undefined;
  const { identifier, email, phone } = body as Record<string, unknown>;
  const value = [identifier, email, phone].find(
    (item): item is string => typeof item === 'string' && item.length > 0,
  );
  // Long values are cut so a huge body cannot make a huge key.
  return value?.slice(0, 254);
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly limiter: RateLimiter,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const rules: RateRule[] = [
      DEFAULT_RULE,
      ...(this.reflector.get<RateRule[]>(RATE_RULES, context.getHandler()) ??
        []),
    ];

    for (const rule of rules) {
      const subject =
        rule.by === 'identifier' ? namedAccount(request) : (request.ip ?? '?');
      if (subject === undefined) continue;

      const { count, resetSeconds } = await this.limiter.hit(
        rule,
        rule.by === 'identifier' ? fingerprint(subject) : subject,
      );
      if (count > rule.limit) {
        response.setHeader('Retry-After', String(resetSeconds));
        throw new HttpException(
          'Too many attempts. Please wait and try again.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
    return true;
  }
}
