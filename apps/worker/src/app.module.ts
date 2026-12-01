import { DynamicModule, Module } from '@nestjs/common';
import {
  WORKER_JOBS,
  WorkerService,
  type ScheduledJobs,
} from './worker.service.js';

@Module({})
export class AppModule {
  /** `jobs` is what to run on a schedule; without it the worker only idles. */
  static register(options: { jobs?: ScheduledJobs } = {}): DynamicModule {
    return {
      module: AppModule,
      providers: [
        WorkerService,
        ...(options.jobs
          ? [{ provide: WORKER_JOBS, useValue: options.jobs }]
          : []),
      ],
    };
  }
}
