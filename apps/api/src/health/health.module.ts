import { DynamicModule, Module } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { HealthController } from './health.controller.js';
import { HEALTH_CHECKS, HealthCheck, HealthService } from './health.service.js';
import { RedisHealthClient } from './redis.client.js';

@Module({})
export class HealthModule {
  static register(redisUrl: string): DynamicModule {
    return {
      module: HealthModule,
      controllers: [HealthController],
      providers: [
        HealthService,
        {
          provide: RedisHealthClient,
          useFactory: () => new RedisHealthClient(redisUrl),
        },
        {
          provide: HEALTH_CHECKS,
          inject: [getConnectionToken(), RedisHealthClient],
          useFactory: (
            database: Connection,
            redis: RedisHealthClient,
          ): HealthCheck[] => [
            {
              name: 'database',
              check: async () => {
                if (!database.db) throw new Error('not connected');
                await database.db.admin().command({ ping: 1 });
              },
            },
            { name: 'redis', check: () => redis.ping() },
          ],
        },
      ],
    };
  }
}
