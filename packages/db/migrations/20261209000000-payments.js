const country = { enum: ['LK', 'QA'] };
const whole = { bsonType: ['int', 'long', 'double'], minimum: 0 };

/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('payments', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'countryCode',
          'orderId',
          'buyerUserId',
          'method',
          'provider',
          'currency',
          'amount',
          'status',
        ],
        properties: {
          countryCode: country,
          amount: whole,
          refundedAmount: whole,
          status: {
            enum: [
              'pending',
              'under_review',
              'succeeded',
              'failed',
              'cancelled',
            ],
          },
        },
      },
    },
  });
  const payments = db.collection('payments');
  await payments.createIndex({ orderId: 1, createdAt: -1 });
  // A provider's reference names one payment.
  await payments.createIndex(
    { provider: 1, providerRef: 1 },
    {
      unique: true,
      partialFilterExpression: { providerRef: { $type: 'string' } },
    },
  );
  await payments.createIndex(
    { bankReference: 1 },
    {
      unique: true,
      partialFilterExpression: { bankReference: { $type: 'string' } },
    },
  );
  await payments.createIndex({ countryCode: 1, status: 1, createdAt: -1 });

  await db.createCollection('paymentEvents');
  // A provider event is handled once, however often it is sent.
  await db
    .collection('paymentEvents')
    .createIndex({ provider: 1, eventId: 1 }, { unique: true });

  await db.createCollection('refunds', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'countryCode',
          'orderId',
          'paymentId',
          'amount',
          'currency',
          'kind',
          'status',
          'reason',
        ],
        properties: {
          countryCode: country,
          amount: { bsonType: ['int', 'long', 'double'], minimum: 1 },
          status: {
            enum: ['requested', 'approved', 'rejected', 'processed', 'failed'],
          },
        },
      },
    },
  });
  const refunds = db.collection('refunds');
  await refunds.createIndex({ orderId: 1, createdAt: -1 });
  await refunds.createIndex({ paymentId: 1 });
  await refunds.createIndex({ countryCode: 1, status: 1, createdAt: -1 });

  await db.createCollection('idempotencyKeys');
  await db
    .collection('idempotencyKeys')
    .createIndex({ userId: 1, action: 1, key: 1 }, { unique: true });
  await db.collection('idempotencyKeys').createIndex({ createdAt: 1 });

  await db.createCollection('reconciliationReports');
  await db
    .collection('reconciliationReports')
    .createIndex({ countryCode: 1, provider: 1, date: 1 }, { unique: true });

  await db.createCollection('mockTransactions');
  await db
    .collection('mockTransactions')
    .createIndex({ providerRef: 1 }, { unique: true });

  await db.createCollection('notificationLogs');
  await db
    .collection('notificationLogs')
    .createIndex({ key: 1 }, { unique: true });

  // Unpaid online orders are found by their due time.
  await db
    .collection('orders')
    .createIndex(
      { paymentDueAt: 1 },
      { partialFilterExpression: { status: 'pending_payment' } },
    );

  // Refunds are their own field now, not a payment status.
  await db.collection('orders').updateMany({ paymentStatus: 'refunded' }, [
    {
      $set: {
        paymentStatus: 'paid',
        refundStatus: 'full',
        refundedAmount: '$totals.grandTotal',
      },
    },
  ]);
  await db
    .collection('orders')
    .updateMany(
      { refundStatus: { $exists: false } },
      { $set: { refundStatus: 'none', refundedAmount: 0 } },
    );
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  for (const name of [
    'notificationLogs',
    'mockTransactions',
    'reconciliationReports',
    'idempotencyKeys',
    'refunds',
    'paymentEvents',
    'payments',
  ]) {
    await db.collection(name).drop();
  }
  await db
    .collection('orders')
    .dropIndex('paymentDueAt_1')
    .catch(() => undefined);
}
