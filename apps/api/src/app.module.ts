import { connectionOptions } from '@mst/db';
import type { ApiEnv } from '@mst/config';
import { DynamicModule, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { LoggerModule } from 'nestjs-pino';
import { AuthModule } from './auth/auth.module.js';
import { CommerceModule } from './commerce/commerce.module.js';
import { loggerOptions } from './common/logger.js';
import { HealthModule } from './health/health.module.js';
import { MarketsModule } from './markets/markets.module.js';
import { OpenApiController } from './openapi/openapi.controller.js';

@Module({})
export class AppModule {
  static register(env: ApiEnv): DynamicModule {
    return {
      module: AppModule,
      controllers: [OpenApiController],
      imports: [
        LoggerModule.forRoot(loggerOptions(env.LOG_LEVEL)),
        MongooseModule.forRoot(env.MONGODB_URI, connectionOptions),
        HealthModule.register(env.REDIS_URL),
        MarketsModule,
        AuthModule.register(env.JWT_SECRET),
        CommerceModule.register({
          allowTestPayments: env.NODE_ENV !== 'production',
        }),
      ],
    };
  }
}
