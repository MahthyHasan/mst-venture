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
  DriverAlerts,
  InventoryJobs,
  NoPush,
  OrderNotifications,
  OrderService,
  OutboxDispatcher,
  PaymentFlow,
  PaymentJobs,
  StockService,
  VapidPush,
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
const sender = new ConsoleMessageSender();
const notifications = new OrderNotifications(models, sender, {
  secret: env.TRACKING_SECRET,
  webUrl: env.WEB_PUBLIC_URL,
});
for (const type of OrderNotifications.EVENTS) {
  outbox.on(type, (event) => notifications.handle(type, event));
}

// A new delivery for a driver: an alert to their phone, or an SMS when that
// is not possible.
const driverAlerts = new DriverAlerts(
  models,
  env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
    ? new VapidPush(
        env.VAPID_PUBLIC_KEY,
        env.VAPID_PRIVATE_KEY,
        env.VAPID_SUBJECT,
      )
    : new NoPush(),
  sender,
);
for (const type of DriverAlerts.EVENTS) {
  outbox.on(type, (event) => driverAlerts.handle(event));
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
    delivery: {
      trackingSecret: env.TRACKING_SECRET,
      locationRetentionDays: env.LOCATION_RETENTION_DAYS,
    },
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
  async hourly() {
    return {
      ...(await payments.hourly()),
      locationsPurged: await orders.delivery.purgeLocations(),
      actionsPurged: await orders.delivery.purgeActions(),
    };
  },
};

const app = await NestFactory.createApplicationContext(
  AppModule.register({ jobs }),
);
app.enableShutdownHooks();
process.once('SIGTERM', () => void connection.close());
process.once('SIGINT', () => void connection.close());
