import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';

@Injectable()
export class WorkerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(WorkerService.name);
  private keepAlive?: NodeJS.Timeout;

  onApplicationBootstrap(): void {
    // Holds the process open until queue connections exist (task P3-04).
    this.keepAlive = setInterval(() => {}, 60_000);
    this.logger.log('Worker ready');
  }

  onApplicationShutdown(): void {
    clearInterval(this.keepAlive);
    this.keepAlive = undefined;
  }

  get isRunning(): boolean {
    return this.keepAlive !== undefined;
  }
}
