import { loadRootEnv, parseEnv, workerEnvSchema } from '@mst/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

function checkEnv(): void {
  try {
    loadRootEnv();
    parseEnv(workerEnvSchema);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}

// The worker runs jobs and schedules only, so it has no HTTP server.
checkEnv();
const app = await NestFactory.createApplicationContext(AppModule);
app.enableShutdownHooks();
