import { apiEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import { createApiClient } from '@mst/contracts';
import { connectDatabase, resetDatabase, withDatabaseName } from '@mst/db';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

describe('markets from MongoDB', () => {
  let app: INestApplication;
  let uri: string;

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, { ...process.env, LOG_LEVEL: 'silent' });
    // A separate database, so tests never touch development data.
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_api');
    await resetDatabase(uri, 'test', { keepSchema: true });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register({ ...env, MONGODB_URI: uri })],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
    const connection = await connectDatabase(uri);
    await connection.dropDatabase();
    await connection.close();
  });

  it('lists both seeded markets', async () => {
    const client = createApiClient({ baseUrl: await app.getUrl() });
    const { markets } = await client.markets();

    expect(markets.map((m) => [m.countryCode, m.currency])).toEqual([
      ['LK', 'LKR'],
      ['QA', 'QAR'],
    ]);
  });
});
