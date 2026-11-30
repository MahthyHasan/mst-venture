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
});
app.useLogger(app.get(Logger));
configureApp(app);
await app.listen(env.API_PORT);
