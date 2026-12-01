import {
  DynamicModule,
  Logger,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Redis } from 'ioredis';
import { RateLimitGuard, RateLimiter, RedisStore } from './rate-limit.js';

/** Holds the Redis connection used for rate limit counters. */
class LimitRedis implements OnApplicationShutdown {
  readonly client: Redis;

  constructor(url: string) {
    this.client = new Redis(url, {
      // Fail at once while disconnected: the limiter then falls back to memory.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    });
    const logger = new Logger('RateLimitRedis');
    let reported = false;
    this.client.on('error', (error: Error) => {
      if (!reported) logger.warn(`Redis connection error: ${error.message}`);
      reported = true;
    });
    this.client.on('ready', () => {
      reported = false;
    });
  }

  onApplicationShutdown(): void {
    this.client.disconnect();
  }
}

@Module({})
export class SecurityModule {
  static register(redisUrl: string): DynamicModule {
    return {
      module: SecurityModule,
      providers: [
        { provide: LimitRedis, useFactory: () => new LimitRedis(redisUrl) },
        {
          provide: RateLimiter,
          inject: [LimitRedis],
          useFactory: (redis: LimitRedis) =>
            new RateLimiter(new RedisStore(redis.client)),
        },
        // Registered before the sign-in guard, so guessing is limited first.
        { provide: APP_GUARD, useClass: RateLimitGuard },
      ],
    };
  }
}
