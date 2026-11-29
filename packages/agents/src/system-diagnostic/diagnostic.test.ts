import { createFakeProvider, runAgentLoop, type ToolOutcome } from '@growthpilot/agent-sdk';
import { describe, expect, it } from 'vitest';

import { AGENTS, echoTool, systemDiagnosticAgent } from '../index.js';

async function simulate(raw: object, attempt = 1) {
  const input = systemDiagnosticAgent.input.parse(raw);
  const llm = createFakeProvider((request) => {
    const reply = systemDiagnosticAgent.simulate?.(request, { input, attempt });
    if (!reply || reply instanceof Error) throw reply ?? new Error('no simulation');
    return reply;
  });
  return runAgentLoop(systemDiagnosticAgent, input, {
    llm,
    model: 'simulated',
    history: [],
    record: () => Promise.resolve(),
    signal: new AbortController().signal,
    invokeTool: async (call): Promise<ToolOutcome> => {
      if (call.name.endsWith('simulate_payment')) {
        return { kind: 'approval_required', approvalId: 'a1' };
      }
      const result = await echoTool.execute(echoTool.input.parse(call.input), {
        signal: new AbortController().signal,
      } as never);
      return { kind: 'result', content: JSON.stringify(result), isError: false };
    },
  });
}

describe('system diagnostic agent', () => {
  it('echoes each step and reports them', async () => {
    await expect(simulate({ message: 'ping', steps: 3 })).resolves.toEqual({
      status: 'succeeded',
      output: { echoed: ['ping (1)', 'ping (2)', 'ping (3)'], completed: true },
    });
  });

  it('pauses when asked to attempt an action needing approval', async () => {
    await expect(simulate({ message: 'ping', requestApproval: true })).resolves.toEqual({
      status: 'suspended',
      approvalIds: ['a1'],
    });
  });

  it('can fail one attempt or refuse', async () => {
    await expect(simulate({ message: 'p', fail: 'once' })).rejects.toMatchObject({
      retryable: true,
    });
    await expect(simulate({ message: 'p', fail: 'once' }, 2)).resolves.toMatchObject({
      status: 'succeeded',
    });
    await expect(simulate({ message: 'p', fail: 'refuse' })).rejects.toMatchObject({
      retryable: false,
    });
  });

  it('is the only agent this build can simulate', () => {
    expect(AGENTS.filter((agent) => agent.simulate).map((agent) => agent.type)).toEqual(['system']);
  });
});
