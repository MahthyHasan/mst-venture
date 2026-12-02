/** @param {import('mongodb').Db} db */
export async function up(db) {
  const country = { countryCode: { enum: ['LK', 'QA'] } };
  const tenant = ['organizationId', 'countryCode'];

  await db.createCollection('vehicles', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [...tenant, 'plate', 'kind', 'status'],
        properties: {
          ...country,
          kind: { enum: ['bike', 'car', 'van', 'truck'] },
          status: { enum: ['active', 'maintenance', 'retired'] },
        },
      },
    },
  });
  // A plate is one vehicle within a country.
  await db
    .collection('vehicles')
    .createIndex({ countryCode: 1, plate: 1 }, { unique: true });

  await db.createCollection('driverProfiles', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [...tenant, 'userId', 'phone', 'availability'],
        properties: {
          ...country,
          availability: { enum: ['available', 'unavailable'] },
        },
      },
    },
  });
  await db
    .collection('driverProfiles')
    .createIndex({ userId: 1, countryCode: 1 }, { unique: true });

  await db.createCollection('shifts', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [...tenant, 'driverUserId', 'startsAt', 'endsAt', 'status'],
        properties: {
          ...country,
          status: { enum: ['scheduled', 'active', 'ended', 'cancelled'] },
        },
      },
    },
  });
  await db
    .collection('shifts')
    .createIndex({ countryCode: 1, status: 1, startsAt: 1 });
  await db
    .collection('shifts')
    .createIndex({ driverUserId: 1, status: 1, startsAt: -1 });
  // A driver is on at most one shift at a time.
  await db.collection('shifts').createIndex(
    { driverUserId: 1 },
    {
      unique: true,
      partialFilterExpression: { status: 'active' },
      name: 'one_active_shift',
    },
  );

  await db.createCollection('driverLocations');
  await db
    .collection('driverLocations')
    .createIndex({ orderId: 1, recordedAt: -1 });
  // For the job that deletes old locations.
  await db.collection('driverLocations').createIndex({ receivedAt: 1 });

  await db.createCollection('driverActions');
  // The same request from a phone is handled once.
  await db
    .collection('driverActions')
    .createIndex({ driverUserId: 1, clientId: 1 }, { unique: true });

  await db.createCollection('pushSubscriptions');
  await db
    .collection('pushSubscriptions')
    .createIndex({ endpoint: 1 }, { unique: true });
  await db.collection('pushSubscriptions').createIndex({ userId: 1 });

  await db.createCollection('cashHandovers', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          ...tenant,
          'currency',
          'driverUserId',
          'orderIds',
          'expectedAmount',
          'declaredAmount',
          'status',
        ],
        properties: {
          ...country,
          status: { enum: ['submitted', 'reconciled', 'flagged'] },
        },
      },
    },
  });
  await db
    .collection('cashHandovers')
    .createIndex({ countryCode: 1, status: 1, createdAt: -1 });
  await db.collection('cashHandovers').createIndex({ driverUserId: 1 });

  const orders = db.collection('orders');
  await orders.createIndex({ driverUserId: 1, status: 1 });
  // Cash orders that have not been counted yet.
  await orders.createIndex(
    { countryCode: 1, 'cash.status': 1 },
    { partialFilterExpression: { 'cash.status': { $exists: true } } },
  );
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  for (const name of [
    'cashHandovers',
    'pushSubscriptions',
    'driverActions',
    'driverLocations',
    'shifts',
    'driverProfiles',
    'vehicles',
  ]) {
    await db.collection(name).drop();
  }
}
