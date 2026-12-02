import { connectionOptions } from '@mst/db';
import { paymentProviders, type ApiEnv } from '@mst/config';
import { DynamicModule, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { LoggerModule } from 'nestjs-pino';
import { AccountModule } from './account/account.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CommerceModule } from './commerce/commerce.module.js';
import { loggerOptions } from './common/logger.js';
import { MediaModule } from './media/media.module.js';
import { SecurityModule } from './security/security.module.js';
import { HealthModule } from './health/health.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { StorefrontModule } from './storefront/storefront.module.js';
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
        AuditModule,
        MediaModule.register({
          bucket: env.S3_BUCKET,
          region: env.S3_REGION,
          endpoint: env.S3_ENDPOINT,
          forcePathStyle: env.S3_FORCE_PATH_STYLE,
          accessKeyId: env.S3_ACCESS_KEY_ID,
          secretAccessKey: env.S3_SECRET_ACCESS_KEY,
        }),
        // Before sign-in, so repeated guessing is stopped first.
        SecurityModule.register(env.REDIS_URL),
        AuthModule.register(env.JWT_SECRET, {
          production: env.NODE_ENV === 'production',
          mfaEncryptionKey: env.MFA_ENCRYPTION_KEY,
          requireAdminMfa: env.ADMIN_MFA_REQUIRED,
        }),
        AccountModule,
        InventoryModule,
        StorefrontModule,
        CommerceModule.register({
          allowTestPayments: env.NODE_ENV !== 'production',
          cardProviders: paymentProviders(env),
          webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
          webUrl: env.WEB_PUBLIC_URL,
          trackingSecret: env.TRACKING_SECRET,
          locationRetentionDays: env.LOCATION_RETENTION_DAYS,
          ...(env.VAPID_PUBLIC_KEY &&
            env.VAPID_PRIVATE_KEY && {
              vapid: {
                publicKey: env.VAPID_PUBLIC_KEY,
                privateKey: env.VAPID_PRIVATE_KEY,
                subject: env.VAPID_SUBJECT,
              },
            }),
        }),
      ],
    };
  }
}
