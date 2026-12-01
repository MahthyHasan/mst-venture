/** @param {import('mongodb').Db} db */
export async function up(db) {
  await db.createCollection('auditLogs', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'organizationId',
          'action',
          'targetType',
          'targetId',
          'summary',
        ],
        properties: {
          organizationId: { bsonType: 'objectId' },
          // Absent for actions that belong to no single country.
          countryCode: { enum: ['LK', 'QA'] },
          actorUserId: { bsonType: 'objectId' },
          action: { bsonType: 'string', minLength: 1 },
          targetType: { bsonType: 'string', minLength: 1 },
          targetId: { bsonType: 'string', minLength: 1 },
          summary: { bsonType: 'string', minLength: 1 },
          createdAt: { bsonType: 'date' },
        },
      },
    },
  });
  const logs = db.collection('auditLogs');
  await logs.createIndex({ countryCode: 1, createdAt: -1 });
  await logs.createIndex({ actorUserId: 1, createdAt: -1 });
  await logs.createIndex({ targetType: 1, targetId: 1, createdAt: -1 });
}

/** @param {import('mongodb').Db} db */
export async function down(db) {
  await db.collection('auditLogs').drop();
}
