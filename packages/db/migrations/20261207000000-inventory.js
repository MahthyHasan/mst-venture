const objectId = { bsonType: 'objectId' };
const country = { enum: ['LK', 'QA'] };
// Whole numbers only: the database itself refuses a negative stock count.
const whole = { bsonType: ['int', 'long'], minimum: 0 };

const scoped = ['organizationId', 'countryCode'];

function validator(required, properties) {
  return { $jsonSchema: { bsonType: 'object', required, properties } };
}

/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('stockBatches', {
    validator: validator(
      [
        ...scoped,
        'warehouseId',
        'productId',
        'batchNumber',
        'quantity',
        'reserved',
        'receivedAt',
      ],
      {
        countryCode: country,
        warehouseId: objectId,
        productId: objectId,
        quantity: whole,
        reserved: whole,
      },
    ),
  });
  const batches = db.collection('stockBatches');
  await batches.createIndex(
    { warehouseId: 1, productId: 1, batchNumber: 1 },
    { unique: true },
  );
  // Picks the earliest expiry first.
  await batches.createIndex({
    warehouseId: 1,
    productId: 1,
    expiresAt: 1,
    receivedAt: 1,
  });
  await batches.createIndex({ expiresAt: 1 }, { sparse: true });

  await db.createCollection('stockHolds', {
    validator: validator([...scoped, 'warehouseId', 'status', 'lines'], {
      countryCode: country,
      status: { enum: ['active', 'released', 'consumed', 'expired'] },
    }),
  });
  const holds = db.collection('stockHolds');
  await holds.createIndex({ orderId: 1 }, { sparse: true });
  await holds.createIndex({ status: 1, expiresAt: 1 });

  await db.createCollection('stockAdjustments', {
    validator: validator(
      [
        ...scoped,
        'warehouseId',
        'productId',
        'batchNumber',
        'quantityChange',
        'reason',
        'status',
        'requestedBy',
      ],
      {
        countryCode: country,
        status: { enum: ['pending', 'approved', 'rejected'] },
      },
    ),
  });
  await db
    .collection('stockAdjustments')
    .createIndex({ countryCode: 1, status: 1, createdAt: -1 });

  await db.createCollection('stockTransfers', {
    validator: validator(
      [
        ...scoped,
        'number',
        'fromWarehouseId',
        'toWarehouseId',
        'status',
        'lines',
        'createdBy',
      ],
      {
        countryCode: country,
        status: { enum: ['in_transit', 'received', 'cancelled'] },
      },
    ),
  });
  const transfers = db.collection('stockTransfers');
  await transfers.createIndex({ number: 1 }, { unique: true });
  await transfers.createIndex({ countryCode: 1, status: 1, createdAt: -1 });

  await db.createCollection('suppliers', {
    validator: validator([...scoped, 'code', 'name', 'isActive'], {
      countryCode: country,
    }),
  });
  await db
    .collection('suppliers')
    .createIndex(
      { organizationId: 1, countryCode: 1, code: 1 },
      { unique: true },
    );

  await db.createCollection('purchaseOrders', {
    validator: validator(
      [
        ...scoped,
        'number',
        'supplierId',
        'warehouseId',
        'currency',
        'status',
        'lines',
        'createdBy',
      ],
      {
        countryCode: country,
        status: {
          enum: [
            'draft',
            'approved',
            'partially_received',
            'received',
            'cancelled',
          ],
        },
      },
    ),
  });
  const orders = db.collection('purchaseOrders');
  await orders.createIndex({ number: 1 }, { unique: true });
  await orders.createIndex({ countryCode: 1, status: 1, createdAt: -1 });

  await db.createCollection('goodsReceipts', {
    validator: validator(
      [
        ...scoped,
        'number',
        'purchaseOrderId',
        'warehouseId',
        'lines',
        'receivedBy',
      ],
      { countryCode: country },
    ),
  });
  const receipts = db.collection('goodsReceipts');
  await receipts.createIndex({ number: 1 }, { unique: true });
  await receipts.createIndex({ purchaseOrderId: 1, createdAt: -1 });

  await db.createCollection('stockAlerts', {
    validator: validator(
      [...scoped, 'key', 'kind', 'productId', 'status', 'quantity', 'openedAt'],
      {
        countryCode: country,
        kind: { enum: ['low_stock', 'near_expiry'] },
        status: { enum: ['open', 'resolved'] },
      },
    ),
  });
  const alerts = db.collection('stockAlerts');
  // Only one open alert for one condition: it is raised once, until it clears.
  await alerts.createIndex(
    { key: 1 },
    { unique: true, partialFilterExpression: { status: 'open' } },
  );
  await alerts.createIndex({ countryCode: 1, status: 1, openedAt: -1 });

  await db.createCollection('outboxEvents', {
    validator: validator(
      [
        'organizationId',
        'type',
        'payload',
        'status',
        'attempts',
        'nextAttemptAt',
      ],
      {
        status: { enum: ['pending', 'processing', 'done', 'failed'] },
      },
    ),
  });
  const outbox = db.collection('outboxEvents');
  await outbox.createIndex({ status: 1, nextAttemptAt: 1 });
  await outbox.createIndex({ status: 1, lockedUntil: 1 });

  // Stock that already exists becomes one batch per product and country, in the
  // country's first warehouse, and its earlier history belongs to that batch,
  // so the books keep adding up.
  const warehouses = await db
    .collection('warehouses')
    .find({ isEnabled: true })
    .sort({ code: 1 })
    .toArray();
  const first = new Map();
  for (const warehouse of warehouses) {
    if (!first.has(warehouse.countryCode))
      first.set(warehouse.countryCode, warehouse);
  }
  const now = new Date();
  for await (const item of db.collection('marketProducts').find({})) {
    const warehouse = first.get(item.countryCode);
    if (!warehouse) continue;
    const { insertedId } = await batches.insertOne({
      organizationId: item.organizationId,
      countryCode: item.countryCode,
      warehouseId: warehouse._id,
      productId: item.productId,
      batchNumber: 'DEFAULT',
      quantity: item.available,
      reserved: item.reserved,
      receivedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await db.collection('stockMovements').updateMany(
      { productId: item.productId, countryCode: item.countryCode },
      {
        $set: {
          warehouseId: warehouse._id,
          batchId: insertedId,
          kind: 'legacy',
        },
      },
    );
  }
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  for (const name of [
    'outboxEvents',
    'stockAlerts',
    'goodsReceipts',
    'purchaseOrders',
    'suppliers',
    'stockTransfers',
    'stockAdjustments',
    'stockHolds',
    'stockBatches',
  ]) {
    await db.collection(name).drop();
  }
}
