import { loadRootEnv, parseEnv, workerEnvSchema } from '@mst/config';
import { connectDatabase, getModels } from '@mst/db';
import {
  AlertService,
  InventoryJobs,
  OutboxDispatcher,
  StockService,
} from '@mst/domain';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

function readEnv() {
  try {
    loadRootEnv();
    return parseEnv(workerEnvSchema);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}

// The worker runs jobs and schedules only, so it has no HTTP server.
const env = readEnv();
const connection = await connectDatabase(env.MONGODB_URI);
const models = getModels(connection);
const logger = new Logger('Outbox');

// What to do for each kind of event. Each is handled at least once, so a
// handler must be safe to run again. Messages to people (email, SMS) are added
// here when a provider exists (P5-15); until then events are recorded as done.
const outbox = new OutboxDispatcher(models)
  .on('stock.alert_opened', (event) => {
    logger.log(`Alert opened: ${JSON.stringify(event.payload)}`);
    return Promise.resolve();
  })
  .on('stock.hold_expired', (event) => {
    logger.log(`Reservation expired: ${JSON.stringify(event.payload)}`);
    return Promise.resolve();
  });

const jobs = new InventoryJobs(
  new StockService(connection, models),
  new AlertService(connection, models),
  outbox,
);

const app = await NestFactory.createApplicationContext(
  AppModule.register({ jobs }),
);
app.enableShutdownHooks();
process.once('SIGTERM', () => void connection.close());
process.once('SIGINT', () => void connection.close());
