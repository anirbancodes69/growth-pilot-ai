// Test support: stand-ins for infrastructure a test never touches.
import type { TaskQueue } from '@growthpilot/control-plane';
import type { Database } from '@growthpilot/db';
import type { Redis } from 'ioredis';

import { DEFAULT_LIMITS, type AuthSettings } from '../auth/settings.js';

export function unusedInfrastructure(): {
  database: Database;
  redis: Redis;
  auth: AuthSettings;
  agents: [];
  taskQueue: TaskQueue;
  systemAgentsEnabled: boolean;
  pipelineImportEnabled: boolean;
} {
  return {
    // Empty objects: any real use fails immediately with a TypeError.
    database: {} as Database,
    redis: {} as Redis,
    agents: [],
    taskQueue: {} as TaskQueue,
    systemAgentsEnabled: false,
    pipelineImportEnabled: false,
    auth: {
      allowedOrigins: [],
      sessionIdleMs: 1,
      sessionAbsoluteMs: 1,
      cookieSecure: true,
      registrationEnabled: false,
      limits: DEFAULT_LIMITS,
      redisKeyPrefix: 'unused',
    },
  };
}
