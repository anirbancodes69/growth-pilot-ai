// Runs the real agent definition over the dataset with any model provider. In
// automated tests the provider is scripted. Measuring a real model costs money and
// needs the owner's approval first (decision D6).
import {
  runAgentLoop,
  toolName,
  type LlmProvider,
  type ToolContext,
  type ToolOutcome,
} from '@growthpilot/agent-sdk';
import { createEngagementAgent } from '@growthpilot/agents';
import { uuidv7 } from '@growthpilot/shared';

import { gradeCase, summarise, type CaseResult, type Summary } from './grade.js';
import type { ExtractionCase, ProposedClaim } from './types.js';

/** The agent bound to one case: its thread is the case's messages. */
function agentFor({ body, earlier = [] }: ExtractionCase) {
  const message = (direction: 'INBOUND' | 'OUTBOUND', text: string) => ({
    id: uuidv7(),
    direction,
    occurredAt: '2026-03-01T09:00:00.000Z',
    subject: null,
    body: text,
  });
  return createEngagementAgent({
    read: () =>
      Promise.resolve({
        channel: 'EMAIL',
        reply: message('INBOUND', body),
        earlier: earlier.map((item) => message(item.direction, item.body)).reverse(),
      }),
  });
}

async function readCase(
  testCase: ExtractionCase,
  llm: LlmProvider,
  model: string,
): Promise<readonly ProposedClaim[]> {
  const agent = agentFor(testCase);
  const input = { conversationId: uuidv7(), messageId: uuidv7() };
  const signal = new AbortController().signal;
  const result = await runAgentLoop(agent, input, {
    llm,
    model,
    history: [],
    signal,
    record: () => Promise.resolve(),
    invokeTool: async (call): Promise<ToolOutcome> => {
      const tool = agent.tools.find((candidate) => toolName(candidate.key) === call.name);
      const parsed = tool?.input.safeParse(call.input);
      if (!tool || !parsed?.success) {
        return { kind: 'result', content: 'That call is not possible.', isError: true };
      }
      // The tool needs only the tenant and the task's input here.
      const context = { tenantId: uuidv7(), taskInput: input, signal } as unknown as ToolContext;
      const output: unknown = await tool.execute(parsed.data, context);
      return { kind: 'result', content: JSON.stringify(output), isError: false };
    },
  });
  if (result.status !== 'succeeded') throw new Error('The agent asked for an approval');
  return result.output.claims;
}

export interface Evaluation {
  readonly agentVersion: string;
  readonly model: string;
  readonly summary: Summary;
  readonly results: readonly CaseResult[];
}

/**
 * Evaluates one model on the cases, one at a time. A case that fails counts every
 * expected claim as missed; the other cases still run.
 */
export async function evaluate(
  cases: readonly ExtractionCase[],
  providerFor: (testCase: ExtractionCase) => LlmProvider,
  model: string,
): Promise<Evaluation> {
  const results: CaseResult[] = [];
  let agentVersion = '';
  for (const testCase of cases) {
    agentVersion ||= agentFor(testCase).version;
    try {
      const claims = await readCase(testCase, providerFor(testCase), model);
      results.push(gradeCase(testCase, claims));
    } catch (error) {
      results.push(
        gradeCase(testCase, [], error instanceof Error ? error.message : 'Unknown failure'),
      );
    }
  }
  return { agentVersion, model, summary: summarise(results), results };
}
