import { z } from 'zod';

import { agentKeySchema, microsSchema, timestampSchema } from '../common.js';
import { ACTION_CLASSES, AGENT_STATUSES, AGENT_TYPES } from '../enums.js';

const semver = z.string().regex(/^\d+\.\d+\.\d+$/);
const toolKey = z.string().min(3).max(64);

export const agentResponseSchema = z.object({
  key: agentKeySchema,
  type: z.enum(AGENT_TYPES),
  name: z.string(),
  description: z.string(),
  status: z.enum(AGENT_STATUSES),
  currentVersion: semver,
  capabilities: z.array(z.string()),
  tools: z.array(z.object({ key: toolKey, actionClass: z.enum(ACTION_CLASSES) })),
  /** This tenant's settings. */
  config: z.object({
    enabled: z.boolean(),
    /** Null inherits the tenant's level. */
    autonomyLevel: z.number().int().min(1).max(3).nullable(),
    dailyBudgetMicros: microsSchema.nullable(),
    disabledTools: z.array(toolKey),
    pinnedVersion: semver.nullable(),
    /** Set while the agent takes no new work; its tasks wait. */
    pausedAt: timestampSchema.nullable().optional(),
    pausedReason: z.string().nullable().optional(),
  }),
});

export const agentListResponseSchema = z.object({ data: z.array(agentResponseSchema) });

export const agentVersionResponseSchema = z.object({
  version: semver,
  instructionsHash: z.string(),
  createdAt: timestampSchema,
});

export const agentVersionListResponseSchema = z.object({
  data: z.array(agentVersionResponseSchema),
});

export const updateAgentConfigRequestSchema = z
  .strictObject({
    enabled: z.boolean().optional(),
    /** Levels 2 and 3 are not yet available (docs/AUTONOMY_POLICY.md). */
    autonomyLevel: z.literal(1).nullable().optional(),
    dailyBudgetMicros: microsSchema.nullable().optional(),
    /** Replaces the list of tools this tenant has switched off. */
    disabledTools: z.array(toolKey).max(100).optional(),
    pinnedVersion: semver.nullable().optional(),
    /** `false` resumes an agent that was paused, automatically or by a person. */
    paused: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { error: 'Provide at least one field' });

export type AgentResponse = z.infer<typeof agentResponseSchema>;
export type AgentVersionResponse = z.infer<typeof agentVersionResponseSchema>;
export type UpdateAgentConfigRequest = z.output<typeof updateAgentConfigRequestSchema>;
