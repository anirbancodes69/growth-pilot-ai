import {
  defineAgent,
  defineTool,
  loadPrompt,
  requestTaskTool,
  toolName,
  type Turn,
} from '@growthpilot/agent-sdk';
import { diagnosticCompletedV1 } from '@growthpilot/contracts';
import { ExternalServiceError } from '@growthpilot/shared';
import { z } from 'zod';

const input = z.strictObject({
  message: z.string().min(1).max(200),
  /** Number of echo calls. */
  steps: z.number().int().min(1).max(5).default(1),
  /** Makes each echo slow, to test cancellation and recovery. */
  delayMs: z.number().int().min(0).max(60_000).default(0),
  /**
   * Provokes failures when the model is simulated: `once` fails the first
   * attempt after one step, `always` fails every attempt, `refuse` declines.
   */
  fail: z.enum(['none', 'once', 'always', 'refuse']).default('none'),
  /** Also request an action that always needs human approval. */
  requestApproval: z.boolean().default(false),
  /** Length of a chain of further tasks created by publishing events. */
  followUps: z.number().int().min(0).max(3).default(0),
  /** Length of a chain of further tasks requested directly with a tool. */
  delegations: z.number().int().min(0).max(3).default(0),
});

const output = z.object({ echoed: z.array(z.string()), completed: z.boolean() });

export type DiagnosticInput = z.output<typeof input>;
export type DiagnosticOutput = z.infer<typeof output>;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });

export const echoTool = defineTool({
  key: 'diagnostic.echo',
  description: 'Returns the given text, optionally after a delay.',
  input: z.strictObject({
    text: z.string().max(300),
    delayMs: z.number().int().min(0).max(60_000),
  }),
  output: z.object({ text: z.string() }),
  actionClass: 'INTERNAL_READ',
  timeoutMs: 90_000,
  async execute({ text, delayMs }, context) {
    if (delayMs > 0) await sleep(delayMs, context.signal);
    return { text };
  },
});

/** Exercises the approval path: the policy engine never allows FINANCIAL actions unattended. */
export const simulatePaymentTool = defineTool({
  key: 'diagnostic.simulate_payment',
  description: 'Pretends to make a payment. No money moves; requires human approval.',
  input: z.strictObject({ amountMicros: z.number().int().min(1).max(1_000_000) }),
  output: z.object({ simulated: z.literal(true) }),
  actionClass: 'FINANCIAL',
  execute: () => Promise.resolve({ simulated: true as const }),
});

const calls = (turns: readonly Turn[], name: string) =>
  turns.flatMap((turn) =>
    turn.type === 'assistant' ? turn.toolCalls.filter((call) => call.name === name) : [],
  );

export const systemDiagnosticAgent = defineAgent<DiagnosticInput, DiagnosticOutput>({
  key: 'system_diagnostic',
  type: 'system',
  version: '1.1.0',
  name: 'System diagnostic',
  description: 'Checks that tasks run, pause, recover and report correctly. Does no business work.',
  objectives: ['Verify the agent platform end to end'],
  instructions: loadPrompt(new URL('../../prompts/system_diagnostic/v2.md', import.meta.url)),
  capabilities: ['diagnostics'],
  input,
  output,
  tools: [echoTool, simulatePaymentTool, requestTaskTool],
  memory: { read: ['task'], write: [] },
  emits: [diagnosticCompletedV1.eventType],
  mayRequest: ['system_diagnostic'],
  model: { tier: 'fast', effort: 'low', maxTokensPerTurn: 2_000 },
  limits: { maxTurns: 12, maxToolCalls: 10, timeoutMs: 5 * 60_000, maxCostMicros: 500_000 },
  retry: { maxAttempts: 3, baseDelayMs: 1_000 },
  concurrency: { perTenant: 4, global: 8 },
  publishes: (input, _output, { taskId }) =>
    input.followUps > 0
      ? [
          {
            eventType: diagnosticCompletedV1.eventType,
            schemaVersion: diagnosticCompletedV1.schemaVersion,
            entityRefs: [{ type: 'task', id: taskId }],
            payload: { taskId, message: input.message, followUps: input.followUps },
          },
        ]
      : [],
  simulate(request, context) {
    const options = input.parse(context.input);
    if (options.fail === 'refuse') return { stopReason: 'refusal' };
    const done = calls(request.turns, toolName(echoTool.key)).length;
    if (
      options.fail === 'always' ||
      (options.fail === 'once' && context.attempt === 1 && done > 0)
    ) {
      return new ExternalServiceError('Simulated model provider outage');
    }
    if (done < options.steps) {
      return {
        toolCalls: [
          {
            name: toolName(echoTool.key),
            input: { text: `${options.message} (${String(done + 1)})`, delayMs: options.delayMs },
          },
        ],
      };
    }
    if (
      options.requestApproval &&
      calls(request.turns, toolName(simulatePaymentTool.key)).length === 0
    ) {
      return {
        toolCalls: [{ name: toolName(simulatePaymentTool.key), input: { amountMicros: 1_000 } }],
      };
    }
    if (
      options.delegations > 0 &&
      calls(request.turns, toolName(requestTaskTool.key)).length === 0
    ) {
      const next = { message: options.message, delegations: options.delegations - 1 };
      return {
        toolCalls: [
          {
            name: toolName(requestTaskTool.key),
            input: { agentKey: 'system_diagnostic', inputJson: JSON.stringify(next) },
          },
        ],
      };
    }
    const echoed = request.turns.flatMap((turn) =>
      turn.type === 'tool_results'
        ? turn.results.flatMap((result) => {
            if (result.isError) return [];
            // Results of other tools do not match the echo schema and are skipped.
            const parsed = echoTool.output.safeParse(JSON.parse(result.content));
            return parsed.success ? [parsed.data.text] : [];
          })
        : [],
    );
    return { answer: { echoed, completed: true } };
  },
});
