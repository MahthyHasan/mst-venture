import { Test } from '@nestjs/testing';
import { AppModule } from './app.module.js';
import { WorkerService } from './worker.service.js';

describe('WorkerService', () => {
  it('runs after startup and stops on shutdown', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    await moduleRef.init();
    const worker = moduleRef.get(WorkerService);

    expect(worker.isRunning).toBe(true);
    await moduleRef.close();
    expect(worker.isRunning).toBe(false);
  });
});
