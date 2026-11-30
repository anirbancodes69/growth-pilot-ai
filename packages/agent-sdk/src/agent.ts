import { agentKeySchema, type AGENT_TYPES } from '@growthpilot/contracts';
import { z } from 'zod';

import type { EventDraft } from './events.js';
import type { FakeReply } from './llm/fake.js';
import type { CompletionRequest, Effort } from './llm/types.js';
import { REQUEST_TASK_TOOL_KEY } from './platform-tools.js';
import { sha256, type Prompt } from './prompt.js';
import { structuredOutputSchema, toolInputSchema, type JsonSchema } from './schema.js';
import { toolName, type Tool } from './tools.js';
import { UNTRUSTED_CONTENT_NOTICE } from './untrusted.js';

export type ModelTier = 'fast' | 'standard' | 'deep';

/** Passed to a simulation so tests and local development can provoke failures. */
export interface SimulationContext {
  readonly input: unknown;
  readonly attempt: number;
}

export interface AgentDefinition<TInput = unknown, TOutput = unknown> {
  readonly key: string;
  readonly type: (typeof AGENT_TYPES)[number];
  /** Semantic version. Any change of behaviour requires a new one. */
  readonly version: string;
  readonly name: string;
  readonly description: string;
  readonly objectives: readonly string[];
  readonly instructions: Prompt;
  readonly capabilities: readonly string[];
  readonly input: z.ZodType<TInput>;
  readonly output: z.ZodType<TOutput>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a list of tools with different shapes
  readonly tools: readonly Tool<any, any>[];
  readonly memory: { readonly read: readonly string[]; readonly write: readonly string[] };
  readonly emits: readonly string[];
  readonly mayRequest: readonly string[];
  readonly model: {
    readonly tier: ModelTier;
    readonly effort: Effort;
    readonly maxTokensPerTurn: number;
  };
  readonly limits: {
    readonly maxTurns: number;
    readonly maxToolCalls: number;
    /** Wall-clock limit of one execution. */
    readonly timeoutMs: number;
    readonly maxCostMicros: number;
  };
  readonly retry: { readonly maxAttempts: number; readonly baseDelayMs: number };
  readonly concurrency: { readonly perTenant: number; readonly global: number };
  /**
   * The events a successful task announces. Recorded in the same transaction as
   * the success; every type must be listed in `emits`.
   */
  publishes?(
    input: TInput,
    output: TOutput,
    context: { readonly taskId: string },
  ): readonly EventDraft[];
  /**
   * Scripted behaviour used when no model is configured. Only system agents may
   * have one, so business results can never be fabricated.
   */
  readonly simulate?: (request: CompletionRequest, context: SimulationContext) => FakeReply | Error;
}

const positive = z.number().int().positive();

const shape = z.object({
  key: agentKeySchema,
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  name: z.string().min(1),
  description: z.string().min(1),
  objectives: z.array(z.string().min(1)).min(1),
  capabilities: z.array(z.string().min(1)),
  model: z.object({ maxTokensPerTurn: positive }),
  limits: z.object({
    maxTurns: positive,
    maxToolCalls: z.number().int().min(0),
    timeoutMs: positive,
    maxCostMicros: positive,
  }),
  retry: z.object({ maxAttempts: positive, baseDelayMs: z.number().int().min(0) }),
  concurrency: z.object({ perTenant: positive, global: positive }),
});

/** Declares a production agent, failing immediately on an inconsistent definition. */
export function defineAgent<TInput, TOutput>(
  definition: AgentDefinition<TInput, TOutput>,
): AgentDefinition<TInput, TOutput> {
  const result = shape.safeParse(definition);
  if (!result.success) {
    throw new TypeError(
      `Invalid agent ${definition.key}: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  const keys = definition.tools.map((tool) => tool.key);
  if (new Set(keys).size !== keys.length) {
    throw new TypeError(`Invalid agent ${definition.key}: duplicate tools`);
  }
  if (keys.includes(REQUEST_TASK_TOOL_KEY) !== definition.mayRequest.length > 0) {
    throw new TypeError(
      `Invalid agent ${definition.key}: ${REQUEST_TASK_TOOL_KEY} and mayRequest go together`,
    );
  }
  if (definition.publishes && definition.emits.length === 0) {
    throw new TypeError(`Invalid agent ${definition.key}: publishes events but declares none`);
  }
  if (definition.simulate && definition.type !== 'system') {
    throw new TypeError(`Invalid agent ${definition.key}: only system agents may be simulated`);
  }
  // Fail now, not on the first execution.
  structuredOutputSchema(definition.output);
  for (const tool of definition.tools) toolInputSchema(tool.input);
  return Object.freeze({ ...definition });
}

/** The system instructions sent to the model: stable for a given agent version. */
export function renderSystemPrompt(agent: AgentDefinition): string {
  return [
    agent.instructions.text,
    `Objectives:\n${agent.objectives.map((objective) => `- ${objective}`).join('\n')}`,
    UNTRUSTED_CONTENT_NOTICE,
    'When you have finished, answer with a single JSON object matching the required schema.',
  ].join('\n\n');
}

export const describeTools = (agent: AgentDefinition) =>
  agent.tools
    .map((tool) => ({
      name: toolName(tool.key),
      description: tool.description,
      inputSchema: toolInputSchema(tool.input),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));

export interface AgentManifest {
  readonly instructionsHash: string;
  readonly inputSchema: JsonSchema;
  readonly outputSchema: JsonSchema;
  readonly config: Record<string, unknown>;
}

/**
 * Everything that determines behaviour, as stored in `agent_versions`. Two
 * definitions with the same version must produce the same manifest.
 */
export function agentManifest(agent: AgentDefinition): AgentManifest {
  return {
    instructionsHash: sha256(renderSystemPrompt(agent)),
    inputSchema: z.toJSONSchema(agent.input, { io: 'input' }),
    outputSchema: structuredOutputSchema(agent.output),
    config: {
      objectives: agent.objectives,
      capabilities: agent.capabilities,
      tools: describeTools(agent).map((description) => {
        const tool = agent.tools.find((candidate) => toolName(candidate.key) === description.name);
        return {
          key: tool?.key,
          actionClass: tool?.actionClass,
          idempotent: tool?.idempotent,
          timeoutMs: tool?.timeoutMs,
          description: description.description,
          inputSchema: description.inputSchema,
        };
      }),
      memory: agent.memory,
      emits: agent.emits,
      mayRequest: agent.mayRequest,
      model: agent.model,
      limits: agent.limits,
      retry: agent.retry,
      concurrency: agent.concurrency,
    },
  };
}
