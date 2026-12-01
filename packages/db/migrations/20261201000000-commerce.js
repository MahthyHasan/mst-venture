const scoped = ['organizationId', 'countryCode'];
const country = { enum: ['LK', 'QA'] };
// Whole numbers only: money in minor units and stock counts.
const whole = { bsonType: ['int', 'long'], minimum: 0 };

function validator(required, properties) {
  return {
    $jsonSchema: {
      bsonType: 'object',
      required: [...required],
      properties,
    },
  };
}

/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('deliveryAreas', {
    validator: validator([...scoped, 'code', 'name', 'deliveryFee'], {
      countryCode: country,
      deliveryFee: whole,
    }),
  });
  await db
    .collection('deliveryAreas')
    .createIndex(
      { organizationId: 1, countryCode: 1, code: 1 },
      { unique: true },
    );

  await db.createCollection('products', {
    validator: validator(['organizationId', 'sku', 'name'], {}),
  });
  await db
    .collection('products')
    .createIndex({ organizationId: 1, sku: 1 }, { unique: true });

  await db.createCollection('marketProducts', {
    validator: validator(
      [...scoped, 'productId', 'price', 'isAvailable', 'available', 'reserved'],
      {
        countryCode: country,
        price: whole,
        // The database itself refuses negative stock.
        available: whole,
        reserved: whole,
      },
    ),
  });
  await db
    .collection('marketProducts')
    .createIndex(
      { organizationId: 1, countryCode: 1, productId: 1 },
      { unique: true },
    );

  // Append-only history of every stock change.
  await db.createCollection('stockMovements', {
    validator: validator(
      [...scoped, 'productId', 'availableChange', 'reservedChange', 'reason'],
      { countryCode: country },
    ),
  });
  await db
    .collection('stockMovements')
    .createIndex({ countryCode: 1, productId: 1, createdAt: -1 });

  await db.createCollection('orders', {
    validator: validator(
      [...scoped, 'orderNumber', 'buyerUserId', 'idempotencyKey', 'status'],
      { countryCode: country },
    ),
  });
  const orders = db.collection('orders');
  await orders.createIndex({ orderNumber: 1 }, { unique: true });
  await orders.createIndex(
    { buyerUserId: 1, idempotencyKey: 1 },
    { unique: true },
  );
  await orders.createIndex({ buyerUserId: 1, createdAt: -1 });
  await orders.createIndex({ countryCode: 1, status: 1, createdAt: -1 });
  await orders.createIndex({ driverUserId: 1, status: 1 });

  await db.createCollection('counters');
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  for (const name of [
    'counters',
    'orders',
    'stockMovements',
    'marketProducts',
    'products',
    'deliveryAreas',
  ]) {
    await db.collection(name).drop();
  }
}
