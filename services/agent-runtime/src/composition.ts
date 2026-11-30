// Where agents meet the domain modules they read from and write to (ADR-0022).
import type { AgentDefinition } from '@growthpilot/agent-sdk';
import { createEngagementAgent, systemDiagnosticAgent } from '@growthpilot/agents';
import { defineCompletion, type Completion } from '@growthpilot/control-plane';
import type { Database } from '@growthpilot/db';
import { readThread, recordEvidence } from '@growthpilot/pipeline';

export interface ComposedAgents {
  readonly agents: readonly AgentDefinition[];
  readonly completions: readonly Completion[];
}

export function composeAgents(database: Database): ComposedAgents {
  const engagement = createEngagementAgent({
    read: (request) => readThread(database, request),
  });
  return {
    agents: [systemDiagnosticAgent, engagement],
    completions: [
      defineCompletion(engagement, (tx, { tenantId, executionId, input, output }) =>
        recordEvidence(tx, {
          tenantId,
          executionId,
          agentKey: engagement.key,
          // From the task: the model names no record.
          conversationId: input.conversationId,
          messageId: input.messageId,
          claims: output.claims,
        }),
      ),
    ],
  };
}
