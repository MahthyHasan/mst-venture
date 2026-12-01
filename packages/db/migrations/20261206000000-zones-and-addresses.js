const objectId = { bsonType: 'objectId' };
const country = { enum: ['LK', 'QA'] };

/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('zones', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'countryCode',
          'code',
          'name',
          'polygon',
          'feeRule',
          'isEnabled',
        ],
        properties: {
          organizationId: objectId,
          countryCode: country,
          code: { bsonType: 'string', minLength: 2 },
          polygon: {
            bsonType: 'object',
            required: ['type', 'coordinates'],
            properties: { type: { enum: ['Polygon'] } },
          },
          feeRule: {
            bsonType: 'object',
            required: ['baseFee'],
            properties: {
              baseFee: { bsonType: ['int', 'long'], minimum: 0 },
              freeOverSubtotal: { bsonType: ['int', 'long'], minimum: 0 },
            },
          },
          isEnabled: { bsonType: 'bool' },
        },
      },
    },
  });
  const zones = db.collection('zones');
  await zones.createIndex(
    { organizationId: 1, countryCode: 1, code: 1 },
    { unique: true },
  );
  // Finds the zone that contains a point.
  await zones.createIndex({ polygon: '2dsphere' });

  await db.createCollection('slotBookings', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'countryCode',
          'zoneId',
          'date',
          'start',
          'count',
        ],
        properties: {
          organizationId: objectId,
          countryCode: country,
          zoneId: objectId,
          date: { bsonType: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
          start: { bsonType: 'string', pattern: '^\\d{2}:\\d{2}$' },
          // The database itself refuses a negative count.
          count: { bsonType: ['int', 'long'], minimum: 0 },
        },
      },
    },
  });
  await db
    .collection('slotBookings')
    .createIndex({ zoneId: 1, date: 1, start: 1 }, { unique: true });
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  await db.collection('slotBookings').drop();
  await db.collection('zones').drop();
}
