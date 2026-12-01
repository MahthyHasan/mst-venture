import {
  Inject,
  Injectable,
  Logger,
  Optional,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';

export const WORKER_JOBS = Symbol('WORKER_JOBS');

/** The scheduled work, as the worker sees it. */
export interface ScheduledJobs {
  /** Events waiting in the outbox, and holds that ran out. */
  everyMinute(): Promise<unknown>;
  /** Expired stock and stock alerts. */
  everyFiveMinutes(): Promise<unknown>;
  /** The daily comparison with payment providers. */
  hourly?(): Promise<unknown>;
}

const MINUTE = 60_000;

@Injectable()
export class WorkerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(WorkerService.name);
  private keepAlive?: NodeJS.Timeout;
  private timers: NodeJS.Timeout[] = [];
  /** A job that is still running is not started again on top of itself. */
  private running = new Set<string>();

  constructor(
    @Optional() @Inject(WORKER_JOBS) private readonly jobs?: ScheduledJobs,
  ) {}

  onApplicationBootstrap(): void {
    // Holds the process open while it waits for the next run.
    this.keepAlive = setInterval(() => {}, MINUTE);
    if (this.jobs) {
      const jobs = this.jobs;
      this.schedule('minute', MINUTE, () => jobs.everyMinute());
      this.schedule('five-minutes', 5 * MINUTE, () => jobs.everyFiveMinutes());
      if (jobs.hourly) {
        const hourly = jobs.hourly.bind(jobs);
        this.schedule('hourly', 60 * MINUTE, () => hourly());
      }
    }
    this.logger.log(
      this.jobs ? 'Worker ready, jobs scheduled' : 'Worker ready',
    );
  }

  onApplicationShutdown(): void {
    clearInterval(this.keepAlive);
    this.keepAlive = undefined;
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
  }

  get isRunning(): boolean {
    return this.keepAlive !== undefined;
  }

  /** Runs a job now and then on a timer; a failure is logged, never fatal. */
  private schedule(name: string, every: number, job: () => Promise<unknown>) {
    const run = async () => {
      if (this.running.has(name)) return;
      this.running.add(name);
      try {
        const result = await job();
        this.logger.log(`${name}: ${JSON.stringify(result)}`);
      } catch (error) {
        // The message only: results and payloads may hold personal data.
        this.logger.error(
          `${name} failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      } finally {
        this.running.delete(name);
      }
    };
    void run();
    this.timers.push(setInterval(() => void run(), every));
  }
}
