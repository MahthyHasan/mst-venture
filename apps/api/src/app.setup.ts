import {
  INestApplication,
  StandardSchemaValidationPipe,
  VersioningType,
} from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ApiErrorFilter } from './common/api-error.filter.js';
import { securityHeaders } from './security/headers.js';

const allowedOrigins = () =>
  (
    process.env.CORS_ORIGINS ??
    'http://localhost:3000,http://localhost:3001,http://localhost:3002'
  ).split(',');

/** Settings shared by the running server and the tests. */
export function configureApp(
  app: INestApplication,
  options: { trustProxy?: boolean; production?: boolean } = {},
): void {
  const express = app.getHttpAdapter().getInstance() as ReturnType<
    NestExpressApplication['getHttpAdapter']
  > extends { getInstance(): infer Instance }
    ? Instance
    : never;
  express.disable('x-powered-by');
  // Only trust forwarded addresses when a known proxy sets them.
  express.set('trust proxy', options.trustProxy ?? false);
  app.use(securityHeaders({ production: options.production ?? false }));
  // Browsers may call the API only from these web apps.
  app.enableCors({ origin: allowedOrigins() });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  // Validates any parameter declared with a schema: @Body({ schema }).
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useGlobalFilters(new ApiErrorFilter());
  app.enableShutdownHooks();
}
