const objectId = { bsonType: 'objectId' };
const country = { enum: ['LK', 'QA'] };
const role = {
  bsonType: 'object',
  required: ['role'],
  properties: {
    role: {
      enum: [
        'super_admin',
        'country_admin',
        'order_manager',
        'warehouse_staff',
        'delivery_manager',
        'driver',
      ],
    },
    countryCode: country,
  },
};

/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('invitations', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'email',
          'name',
          'roles',
          'invitedByUserId',
          'tokenHash',
          'expiresAt',
        ],
        properties: {
          organizationId: objectId,
          email: { bsonType: 'string' },
          roles: { bsonType: 'array', minItems: 1, items: role },
          invitedByUserId: objectId,
          tokenHash: { bsonType: 'string' },
          expiresAt: { bsonType: 'date' },
        },
      },
    },
  });
  await db
    .collection('invitations')
    .createIndex({ tokenHash: 1 }, { unique: true });
  await db
    .collection('invitations')
    .createIndex({ organizationId: 1, email: 1, createdAt: -1 });

  await db.createCollection('verificationCodes', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['userId', 'channel', 'target', 'codeHash', 'expiresAt'],
        properties: {
          userId: objectId,
          channel: { enum: ['email', 'phone'] },
          codeHash: { bsonType: 'string' },
          expiresAt: { bsonType: 'date' },
        },
      },
    },
  });
  await db
    .collection('verificationCodes')
    .createIndex({ userId: 1, channel: 1, createdAt: -1 });
  // Expired codes are cleaned up a day later.
  await db
    .collection('verificationCodes')
    .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 86_400 });

  for (const name of ['branches', 'warehouses']) {
    await db.createCollection(name, {
      validator: {
        $jsonSchema: {
          bsonType: 'object',
          required: [
            'organizationId',
            'countryCode',
            'code',
            'name',
            'isEnabled',
          ],
          properties: {
            organizationId: objectId,
            countryCode: country,
            code: { bsonType: 'string', minLength: 2 },
            name: { bsonType: 'string', minLength: 2 },
            isEnabled: { bsonType: 'bool' },
          },
        },
      },
    });
    await db
      .collection(name)
      .createIndex(
        { organizationId: 1, countryCode: 1, code: 1 },
        { unique: true },
      );
  }
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  for (const name of [
    'invitations',
    'verificationCodes',
    'branches',
    'warehouses',
  ]) {
    await db.collection(name).drop();
  }
}
