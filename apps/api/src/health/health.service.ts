import { Inject, Injectable } from '@nestjs/common';
import { runHealthChecks, type HealthCheck, type HealthReport } from '@growthpilot/platform';
import type { Logger } from '@growthpilot/shared';

import { HEALTH_CHECKS, LOGGER } from '../tokens.js';

@Injectable()
export class HealthService {
  constructor(
    @Inject(HEALTH_CHECKS) private readonly checks: readonly HealthCheck[],
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  readiness(): Promise<HealthReport> {
    return runHealthChecks(this.checks, { logger: this.logger });
  }
}
