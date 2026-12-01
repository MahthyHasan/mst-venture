import {
  INestApplication,
  StandardSchemaValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ApiErrorFilter } from './common/api-error.filter.js';

const allowedOrigins = () =>
  (
    process.env.CORS_ORIGINS ??
    'http://localhost:3000,http://localhost:3001,http://localhost:3002'
  ).split(',');

/** Settings shared by the running server and the tests. */
export function configureApp(app: INestApplication): void {
  // Browsers may call the API only from these web apps.
  app.enableCors({ origin: allowedOrigins() });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  // Validates any parameter declared with a schema: @Body({ schema }).
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useGlobalFilters(new ApiErrorFilter());
  app.enableShutdownHooks();
}
