import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

// The worker runs jobs and schedules only, so it has no HTTP server.
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(AppModule);
  app.enableShutdownHooks();
}
await bootstrap();
