/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('pickLists', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'countryCode',
          'orderId',
          'warehouseId',
          'status',
          'pickerUserId',
          'lines',
        ],
        properties: {
          countryCode: { enum: ['LK', 'QA'] },
          status: { enum: ['picking', 'packed', 'cancelled'] },
        },
      },
    },
  });
  const pickLists = db.collection('pickLists');
  // One pick list per order: this is what stops two people claiming it.
  await pickLists.createIndex({ orderId: 1 }, { unique: true });
  await pickLists.createIndex({ countryCode: 1, status: 1, claimedAt: -1 });
  // Replacements waiting for the buyer, found by their time limit.
  await pickLists.createIndex(
    { 'lines.substitution.expiresAt': 1 },
    { partialFilterExpression: { 'lines.substitution.status': 'proposed' } },
  );
  await db
    .collection('orders')
    .updateMany(
      { extraHoldIds: { $exists: false } },
      { $set: { extraHoldIds: [] } },
    );
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  await db.collection('pickLists').drop();
}
