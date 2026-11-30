import { Inject, Injectable, Logger } from '@nestjs/common';

export const HEALTH_CHECKS = Symbol('HEALTH_CHECKS');
export const HEALTH_TIMEOUT_MS = 2_000;

/** One dependency the API needs. `check` rejects when it is unavailable. */
export interface HealthCheck {
  name: string;
  check(): Promise<unknown>;
}

export type CheckStatus = 'up' | 'down';

export interface HealthReport {
  status: 'ok' | 'error';
  checks: Record<string, { status: CheckStatus }>;
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    @Inject(HEALTH_CHECKS) private readonly healthChecks: HealthCheck[],
  ) {}

  async report(): Promise<HealthReport> {
    const results = await Promise.all(
      this.healthChecks.map(
        async (item) => [item.name, await this.run(item)] as const,
      ),
    );

    return {
      status: results.every(([, status]) => status === 'up') ? 'ok' : 'error',
      checks: Object.fromEntries(
        results.map(([name, status]) => [name, { status }]),
      ),
    };
  }

  private async run(item: HealthCheck): Promise<CheckStatus> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('timed out')),
        HEALTH_TIMEOUT_MS,
      );
    });

    try {
      await Promise.race([item.check(), timeout]);
      return 'up';
    } catch (error) {
      // The reason stays in the log; it may contain internal addresses.
      this.logger.warn(`${item.name} is down: ${(error as Error).message}`);
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }
}
