import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { Database } from '@growthpilot/db';
import type { HealthCheck } from '@growthpilot/platform';
import { systemClock, type Clock, type Logger } from '@growthpilot/shared';
import type { Redis } from 'ioredis';

import { AgentsController } from './agents/agents.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { RateLimiter } from './auth/rate-limiter.js';
import type { AuthSettings } from './auth/settings.js';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { SecurityGuard } from './http/security.guard.js';
import { TenantAccessService } from './tenants/tenant-access.service.js';
import { TenantsController } from './tenants/tenants.controller.js';
import { TenantsService } from './tenants/tenants.service.js';
import { AUTH_SETTINGS, CLOCK, DATABASE, HEALTH_CHECKS, LOGGER, REDIS } from './tokens.js';

export interface AppDependencies {
  readonly logger: Logger;
  readonly healthChecks: readonly HealthCheck[];
  readonly database: Database;
  readonly redis: Redis;
  readonly auth: AuthSettings;
  readonly clock?: Clock;
}

@Module({})
export class AppModule {
  /** Infrastructure is passed in so tests can replace it. */
  static register(dependencies: AppDependencies): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, AuthController, TenantsController, AgentsController],
      providers: [
        HealthService,
        AuthService,
        RateLimiter,
        TenantAccessService,
        TenantsService,
        { provide: APP_GUARD, useClass: SecurityGuard },
        { provide: LOGGER, useValue: dependencies.logger },
        { provide: HEALTH_CHECKS, useValue: dependencies.healthChecks },
        { provide: DATABASE, useValue: dependencies.database },
        { provide: REDIS, useValue: dependencies.redis },
        { provide: AUTH_SETTINGS, useValue: dependencies.auth },
        { provide: CLOCK, useValue: dependencies.clock ?? systemClock },
      ],
    };
  }
}
