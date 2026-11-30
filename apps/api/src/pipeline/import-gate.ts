import { Inject, Injectable } from '@nestjs/common';
import { ForbiddenError } from '@growthpilot/shared';

import { RateLimiter } from '../auth/rate-limiter.js';
import { PIPELINE_IMPORT_ENABLED } from '../tokens.js';

/** What every import of personal data passes first. */
@Injectable()
export class ImportGate {
  constructor(
    @Inject(PIPELINE_IMPORT_ENABLED) private readonly enabled: boolean,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  async admit(tenantId: string): Promise<void> {
    if (!this.enabled) {
      throw new ForbiddenError('Importing is switched off in this environment');
    }
    await this.limits.consumeImport(tenantId);
  }
}
