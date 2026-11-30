const timestamps = {
  createdAt: { bsonType: 'date' },
  updatedAt: { bsonType: 'date' },
};

/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('organizations', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['slug', 'name'],
        properties: {
          slug: { bsonType: 'string', minLength: 1 },
          name: { bsonType: 'string', minLength: 1 },
          ...timestamps,
        },
      },
    },
  });
  await db
    .collection('organizations')
    .createIndex({ slug: 1 }, { unique: true });

  await db.createCollection('markets', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'countryCode',
          'name',
          'currency',
          'currencyExponent',
          'timeZone',
          'isEnabled',
        ],
        properties: {
          organizationId: { bsonType: 'objectId' },
          countryCode: { enum: ['LK', 'QA'] },
          name: { bsonType: 'string', minLength: 1 },
          currency: { enum: ['LKR', 'QAR'] },
          currencyExponent: { bsonType: 'int', minimum: 0, maximum: 4 },
          timeZone: { bsonType: 'string', minLength: 1 },
          isEnabled: { bsonType: 'bool' },
          ...timestamps,
        },
      },
    },
  });
  await db
    .collection('markets')
    .createIndex({ organizationId: 1, countryCode: 1 }, { unique: true });
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  await db.collection('markets').drop();
  await db.collection('organizations').drop();
}
