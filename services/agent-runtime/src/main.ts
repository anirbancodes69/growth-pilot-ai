import { SUBSCRIPTIONS } from '@growthpilot/agents';
import { activeTraceIds } from '@growthpilot/control-plane';
import { EnvValidationError, loadEnv } from '@growthpilot/config/env';
import { createDatabase, migrationsCheck } from '@growthpilot/db';
import {
  postgresDependency,
  redisDependency,
  registerShutdown,
  startHeartbeat,
  startTracing,
} from '@growthpilot/platform';
import { createLogger } from '@growthpilot/shared';

import { composeAgents } from './composition.js';
import { runtimeEnvSchema } from './env.js';
import { anthropicModels, canSimulate, simulatedModels } from './models.js';
import { startRuntime } from './runtime.js';

function loadOrExit() {
  try {
    return loadEnv(runtimeEnvSchema);
  } catch (error) {
    if (!(error instanceof EnvValidationError)) throw error;
    process.stderr.write(`agent-runtime: ${error.message}\n`);
    process.exit(1);
  }
}

const env = loadOrExit();
const logger = createLogger({
  service: 'agent-runtime',
  env: env.NODE_ENV,
  version: env.APP_VERSION,
  level: env.LOG_LEVEL,
  traceContext: activeTraceIds,
});
const tracing = startTracing({
  service: 'agent-runtime',
  version: env.APP_VERSION,
  environment: env.NODE_ENV,
  endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
});
const database = createDatabase({
  connectionString: env.DATABASE_URL,
  onError: (error) => {
    logger.warn({ err: error }, 'database connection error');
  },
});

const real =
  env.LLM_PROVIDER === 'anthropic' && env.ANTHROPIC_API_KEY
    ? anthropicModels(env.ANTHROPIC_API_KEY, {
        fast: env.LLM_MODEL_FAST,
        standard: env.LLM_MODEL_STANDARD,
        deep: env.LLM_MODEL_DEEP,
      })
    : undefined;
if (env.LLM_PROVIDER === 'anthropic') {
  logger.warn('using the Claude API: model calls cost money, within the configured budgets');
}

const runtime = await startRuntime({
  database,
  redisUrl: env.REDIS_URL,
  ...composeAgents(database),
  subscriptions: SUBSCRIPTIONS,
  models: real ?? simulatedModels,
  ...(real ? {} : { canRun: canSimulate }),
  logger,
  leaseMs: env.TASK_LEASE_SECONDS * 1_000,
  externalCommunicationEnabled: env.EXTERNAL_COMMUNICATION_ENABLED,
  ...(env.AGENT_QUEUES ? { queues: env.AGENT_QUEUES } : {}),
  ...(env.QUEUE_PREFIX ? { queuePrefix: env.QUEUE_PREFIX } : {}),
});

const dependencies = [
  postgresDependency(env.DATABASE_URL, logger),
  redisDependency(env.REDIS_URL, logger),
  migrationsCheck(env.DATABASE_URL),
];
const beat = startHeartbeat({ file: env.HEARTBEAT_FILE, checks: dependencies, logger });
registerShutdown({
  logger,
  // Must finish within the container's stop grace period.
  timeoutMs: 15_000,
  tasks: [
    () => {
      beat.stop();
    },
    () => runtime.stop(),
    () => database.close(),
    ...dependencies.map((dependency) => () => dependency.close()),
    () => tracing.shutdown(),
  ],
});
await beat.beat();
logger.info({ provider: env.LLM_PROVIDER ?? 'simulated' }, 'agent-runtime started');
