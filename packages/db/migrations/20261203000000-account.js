/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('addresses', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'userId',
          'label',
          'recipientName',
          'recipientPhone',
          'countryCode',
          'areaCode',
          'line',
          'isDefault',
        ],
        properties: {
          organizationId: { bsonType: 'objectId' },
          userId: { bsonType: 'objectId' },
          label: { enum: ['Home', 'Office', 'Other'] },
          countryCode: { enum: ['LK', 'QA'] },
          isDefault: { bsonType: 'bool' },
        },
      },
    },
  });
  await db.collection('addresses').createIndex({ userId: 1, createdAt: 1 });

  await db.createCollection('contactMessages', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['organizationId', 'name', 'email', 'message'],
        properties: {
          organizationId: { bsonType: 'objectId' },
          message: { bsonType: 'string', minLength: 10, maxLength: 2000 },
        },
      },
    },
  });
  await db.collection('contactMessages').createIndex({ createdAt: -1 });

  await db.createCollection('passwordResets', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['userId', 'codeHash', 'expiresAt', 'attempts'],
        properties: {
          userId: { bsonType: 'objectId' },
          codeHash: { bsonType: 'string' },
          attempts: { bsonType: ['int', 'long'], minimum: 0 },
        },
      },
    },
  });
  await db
    .collection('passwordResets')
    .createIndex({ userId: 1, createdAt: -1 });
  await db
    .collection('passwordResets')
    .createIndex({ resetTokenHash: 1 }, { sparse: true });
  // Removes used and expired requests a day after they can no longer work.
  await db
    .collection('passwordResets')
    .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 86_400 });
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  await db.collection('passwordResets').drop();
  await db.collection('contactMessages').drop();
  await db.collection('addresses').drop();
}
