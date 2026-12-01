import { apiEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';

function readEnv() {
  try {
    loadRootEnv();
    return parseEnv(apiEnvSchema);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}

const env = readEnv();
const app = await NestFactory.create(AppModule.register(env), {
  bufferLogs: true,
  // Payment providers sign the exact bytes they send.
  rawBody: true,
});
app.useLogger(app.get(Logger));
configureApp(app, {
  trustProxy: env.TRUST_PROXY,
  production: env.NODE_ENV === 'production',
});
await app.listen(env.API_PORT);
