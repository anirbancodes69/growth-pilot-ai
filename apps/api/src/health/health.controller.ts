import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import type { HealthReport } from '@growthpilot/platform';

import { Public } from '../http/access.js';
import { HealthService } from './health.service.js';

interface StatusResponse {
  status(code: number): unknown;
}

/** Unauthenticated operational endpoints (docs/API_DESIGN.md §2 "Operational"). */
@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Get('live')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready(@Res({ passthrough: true }) response: StatusResponse): Promise<HealthReport> {
    const report = await this.health.readiness();
    response.status(report.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return report;
  }
}
