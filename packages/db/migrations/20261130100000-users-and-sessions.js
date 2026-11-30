/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('users', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['organizationId', 'name', 'passwordHash', 'status'],
        // An account can be signed into with at least one of these.
        anyOf: [{ required: ['email'] }, { required: ['phone'] }],
        properties: {
          organizationId: { bsonType: 'objectId' },
          name: { bsonType: 'string', minLength: 1 },
          email: { bsonType: 'string', minLength: 3 },
          phone: { bsonType: 'string', pattern: '^\\+[1-9][0-9]{7,14}$' },
          passwordHash: { bsonType: 'string', pattern: '^\\$argon2id\\$' },
          status: { enum: ['active', 'suspended'] },
          createdAt: { bsonType: 'date' },
          updatedAt: { bsonType: 'date' },
        },
      },
    },
  });
  // Unique among the accounts that have the field.
  for (const field of ['email', 'phone']) {
    await db.collection('users').createIndex(
      { organizationId: 1, [field]: 1 },
      {
        unique: true,
        partialFilterExpression: { [field]: { $type: 'string' } },
      },
    );
  }

  await db.createCollection('sessions', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'userId',
          'tokenHash',
          'expiresAt',
          'absoluteExpiresAt',
        ],
        properties: {
          organizationId: { bsonType: 'objectId' },
          userId: { bsonType: 'objectId' },
          tokenHash: { bsonType: 'string' },
          usedTokenHashes: { bsonType: 'array', maxItems: 100 },
          userAgent: { bsonType: 'string' },
          lastUsedAt: { bsonType: 'date' },
          expiresAt: { bsonType: 'date' },
          absoluteExpiresAt: { bsonType: 'date' },
          revokedAt: { bsonType: 'date' },
          revokedReason: { enum: ['logout', 'reuse', 'account'] },
          createdAt: { bsonType: 'date' },
          updatedAt: { bsonType: 'date' },
        },
      },
    },
  });
  await db.collection('sessions').createIndex({ userId: 1, revokedAt: 1 });
  // Removes sessions after they can no longer be used.
  await db
    .collection('sessions')
    .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  await db.collection('sessions').drop();
  await db.collection('users').drop();
}
