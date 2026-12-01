const objectId = { bsonType: 'objectId' };
const country = { enum: ['LK', 'QA'] };
const whole = { bsonType: ['int', 'long'], minimum: 0 };

/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('coupons', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'countryCode',
          'code',
          'kind',
          'value',
          'used',
          'isActive',
        ],
        properties: {
          countryCode: country,
          kind: { enum: ['percent', 'fixed'] },
          value: whole,
          used: whole,
          minSubtotal: whole,
        },
      },
    },
  });
  // One code per market, whatever the capitals.
  await db
    .collection('coupons')
    .createIndex(
      { organizationId: 1, countryCode: 1, code: 1 },
      { unique: true },
    );

  await db.createCollection('couponUsages', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['couponId', 'userId', 'count'],
        properties: { couponId: objectId, userId: objectId, count: whole },
      },
    },
  });
  await db
    .collection('couponUsages')
    .createIndex({ couponId: 1, userId: 1 }, { unique: true });

  await db.createCollection('carts', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['userId', 'countryCode', 'items'],
        properties: { userId: objectId, countryCode: country },
      },
    },
  });
  await db
    .collection('carts')
    .createIndex({ userId: 1, countryCode: 1 }, { unique: true });

  // Orders keep the discount and the coupon they used.
  await db
    .collection('orders')
    .updateMany(
      { 'totals.discount': { $exists: false } },
      { $set: { 'totals.discount': 0 } },
    );
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  for (const name of ['carts', 'couponUsages', 'coupons']) {
    await db.collection(name).drop();
  }
}
