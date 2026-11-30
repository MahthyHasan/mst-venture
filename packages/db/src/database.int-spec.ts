import { loadRootEnv, parseEnv, dbEnvSchema } from '@mst/config';
import type { Connection } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectDatabase } from './connection.js';
import { migrateDatabase } from './migrate.js';
import { getModels } from './models.js';
import { resetDatabase } from './reset.js';
import { seedDatabase } from './seed.js';
import { withDatabaseName } from './uri.js';

loadRootEnv();
// A separate database, so tests never erase development data.
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_db',
);

describe('database', () => {
  let connection: Connection;
  let models: ReturnType<typeof getModels>;

  beforeAll(async () => {
    await resetDatabase(uri, 'test');
    connection = await connectDatabase(uri);
    models = getModels(connection);
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  it('rebuilds an empty database with both markets switched off', async () => {
    const markets = await models.Market.find().sort({ countryCode: 1 }).lean();

    expect(
      markets.map((m) => [m.countryCode, m.currency, m.isEnabled]),
    ).toEqual([
      ['LK', 'LKR', false],
      ['QA', 'QAR', false],
    ]);
  });

  it('can migrate and seed again without changes', async () => {
    await models.Market.updateOne({ countryCode: 'LK' }, { isEnabled: true });

    expect(await migrateDatabase(uri)).toEqual([]);
    await seedDatabase(connection);

    expect(await models.Organization.countDocuments()).toBe(1);
    expect(await models.Market.countDocuments()).toBe(2);
    const lk = await models.Market.findOne({ countryCode: 'LK' }).orFail();
    expect(lk.isEnabled).toBe(true);
  });

  it('enforces one market per country', async () => {
    const existing = await models.Market.findOne({ countryCode: 'QA' })
      .orFail()
      .lean();
    const { _id, ...copy } = existing;

    await expect(
      connection.collection('markets').insertOne(copy),
    ).rejects.toThrow(/duplicate key/);
  });

  it('rejects invalid documents written without Mongoose', async () => {
    await expect(
      connection.collection('markets').insertOne({ countryCode: 'XX' }),
    ).rejects.toThrow(/validation/i);
  });

  it('rejects unknown fields', async () => {
    const withUnknownField: Record<string, unknown> = {
      slug: 'x',
      name: 'X',
      surprise: true,
    };

    await expect(models.Organization.create(withUnknownField)).rejects.toThrow(
      /surprise/,
    );
  });

  it('commits a transaction', async () => {
    await connection.transaction(async (session) => {
      await models.Organization.create(
        [
          { slug: 'committed-1', name: 'One' },
          { slug: 'committed-2', name: 'Two' },
        ],
        { session, ordered: true },
      );
    });

    expect(
      await models.Organization.countDocuments({ slug: /^committed-/ }),
    ).toBe(2);
  });

  it('rolls back every write when a transaction fails', async () => {
    await expect(
      connection.transaction(async (session) => {
        await models.Organization.create(
          [{ slug: 'rolled-back', name: 'Gone' }],
          { session },
        );
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');

    expect(
      await models.Organization.exists({ slug: 'rolled-back' }),
    ).toBeNull();
  });
});
