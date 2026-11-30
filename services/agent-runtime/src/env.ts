import { hasPrice, PRICE_BOOK } from '@growthpilot/control-plane';
import { workerEnvSchema } from '@growthpilot/platform';
import { z } from 'zod';

const list = z.string().transform((value) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
);

export const runtimeEnvSchema = workerEnvSchema
  .extend({
    /** `simulated` runs only system agents; `anthropic` calls the Claude API and costs money. */
    LLM_PROVIDER: z.enum(['simulated', 'anthropic']).optional(),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    LLM_MODEL_FAST: z.string().default('claude-haiku-5-5'),
    LLM_MODEL_STANDARD: z.string().default('claude-sonnet-5-5'),
    LLM_MODEL_DEEP: z.string().default('claude-opus-5-5'),
    /** Agent keys this replica serves; all when unset. */
    AGENT_QUEUES: list.optional(),
    TASK_LEASE_SECONDS: z.coerce.number().int().min(2).max(600).default(60),
    QUEUE_PREFIX: z.string().optional(),
  })
  .superRefine((env, context) => {
    if (env.NODE_ENV === 'production' && !env.LLM_PROVIDER) {
      context.addIssue({
        code: 'custom',
        path: ['LLM_PROVIDER'],
        message: 'must be chosen explicitly in production',
      });
    }
    if (env.LLM_PROVIDER === 'anthropic') {
      for (const variable of ['LLM_MODEL_FAST', 'LLM_MODEL_STANDARD', 'LLM_MODEL_DEEP'] as const) {
        if (!hasPrice(PRICE_BOOK, env[variable])) {
          context.addIssue({
            code: 'custom',
            path: [variable],
            message: 'has no configured price, so spending could not be limited',
          });
        }
      }
    }
    if (env.LLM_PROVIDER === 'anthropic' && !env.ANTHROPIC_API_KEY) {
      context.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'is required when LLM_PROVIDER is anthropic',
      });
    }
  });
