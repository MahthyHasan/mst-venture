import {
  loadRootEnv,
  parseEnv,
  paymentProviders,
  workerEnvSchema,
} from '@mst/config';
import { connectDatabase, getModels } from '@mst/db';
import {
  AlertService,
  AuditService,
  CatalogService,
  createProviderRegistry,
  InventoryJobs,
  OrderNotifications,
  OrderService,
  OutboxDispatcher,
  PaymentFlow,
  PaymentJobs,
  StockService,
} from '@mst/domain';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { ConsoleMessageSender } from './console-sender.js';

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

// Messages to buyers. Until an email and SMS provider exists (needs accounts),
// they are only noted in the log.
const notifications = new OrderNotifications(
  models,
  new ConsoleMessageSender(),
);
for (const type of OrderNotifications.EVENTS) {
  outbox.on(type, (event) => notifications.handle(type, event));
}

const audit = new AuditService(models);
const orders = new OrderService(
  connection,
  models,
  new CatalogService(connection, models, audit),
  audit,
  {
    allowTestPayments: env.NODE_ENV !== 'production',
    providers: createProviderRegistry(models, paymentProviders(env), {
      webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
      webUrl: env.WEB_PUBLIC_URL,
    }),
    payments: { webUrl: env.WEB_PUBLIC_URL },
  },
);
const payments = new PaymentJobs(
  new PaymentFlow(connection, models, orders, audit),
);
const inventory = new InventoryJobs(
  new StockService(connection, models),
  new AlertService(connection, models),
  outbox,
);

const jobs = {
  async everyMinute() {
    return {
      ...(await inventory.everyMinute()),
      payments: await payments.everyMinute(),
      replacements: await orders.fulfilment.expireSubstitutions(),
    };
  },
  everyFiveMinutes: () => inventory.everyFiveMinutes(),
  hourly: () => payments.hourly(),
};

const app = await NestFactory.createApplicationContext(
  AppModule.register({ jobs }),
);
app.enableShutdownHooks();
process.once('SIGTERM', () => void connection.close());
process.once('SIGINT', () => void connection.close());
