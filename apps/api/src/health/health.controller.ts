import type { HealthReport, LiveReport } from '@mst/contracts';
import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { HealthService } from './health.service.js';
import { Public } from '../auth/decorators.js';

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** The process is running. Does not check dependencies. */
  @Get('live')
  live(): LiveReport {
    return { status: 'ok' };
  }

  /** The API can serve requests. Answers 503 when a dependency is down. */
  @Get()
  async ready(
    @Res({ passthrough: true }) response: Response,
  ): Promise<HealthReport> {
    const report = await this.health.report();
    if (report.status !== 'ok') {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return report;
  }
}
