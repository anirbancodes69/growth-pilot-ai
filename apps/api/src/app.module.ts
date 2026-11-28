import { Module, type DynamicModule } from '@nestjs/common';
import type { HealthCheck } from '@growthpilot/platform';
import type { Logger } from '@growthpilot/shared';

import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { HEALTH_CHECKS, LOGGER } from './tokens.js';

export interface AppDependencies {
  readonly logger: Logger;
  readonly healthChecks: readonly HealthCheck[];
}

@Module({})
export class AppModule {
  /** Infrastructure is passed in so tests can replace it. */
  static register({ logger, healthChecks }: AppDependencies): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController],
      providers: [
        HealthService,
        { provide: LOGGER, useValue: logger },
        { provide: HEALTH_CHECKS, useValue: healthChecks },
      ],
    };
  }
}
