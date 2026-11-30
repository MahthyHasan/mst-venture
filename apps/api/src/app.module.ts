import { connectionOptions } from '@mst/db';
import type { ApiEnv } from '@mst/config';
import { DynamicModule, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { LoggerModule } from 'nestjs-pino';
import { loggerOptions } from './common/logger.js';
import { HealthModule } from './health/health.module.js';

@Module({})
export class AppModule {
  static register(env: ApiEnv): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggerModule.forRoot(loggerOptions(env.LOG_LEVEL)),
        MongooseModule.forRoot(env.MONGODB_URI, connectionOptions),
        HealthModule.register(env.REDIS_URL),
      ],
    };
  }
}
