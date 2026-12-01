import { Test } from '@nestjs/testing';
import { AppModule } from './app.module.js';
import { WorkerService } from './worker.service.js';

describe('WorkerService', () => {
  it('runs after startup and stops on shutdown', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register()],
    }).compile();
    await moduleRef.init();
    const worker = moduleRef.get(WorkerService);

    expect(worker.isRunning).toBe(true);
    await moduleRef.close();
    expect(worker.isRunning).toBe(false);
  });
});

describe('scheduled jobs', () => {
  it('runs them at startup, and not again while one is still running', async () => {
    const calls = { minute: 0, five: 0 };
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => (release = resolve));
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          jobs: {
            everyMinute: async () => {
              calls.minute += 1;
              await blocked;
            },
            everyFiveMinutes: () => {
              calls.five += 1;
              return Promise.resolve();
            },
          },
        }),
      ],
    }).compile();
    await moduleRef.init();

    expect(calls).toEqual({ minute: 1, five: 1 });
    release();
    await moduleRef.close();
  });

  it('keeps going when a job fails', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          jobs: {
            everyMinute: () => Promise.reject(new Error('database is down')),
            everyFiveMinutes: () => Promise.resolve(),
          },
        }),
      ],
    }).compile();
    await moduleRef.init();
    const worker = moduleRef.get(WorkerService);

    expect(worker.isRunning).toBe(true);
    await moduleRef.close();
  });
});
