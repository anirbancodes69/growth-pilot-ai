import { defineSubscription, type Subscription } from '@growthpilot/agent-sdk';
import { diagnosticCompletedV1 } from '@growthpilot/contracts';

/**
 * Which events create which tasks (docs/ORCHESTRATION.md §4). Versioned with the
 * agents; business subscriptions arrive with the business agents.
 */
export const SUBSCRIPTIONS: readonly Subscription[] = [
  defineSubscription(diagnosticCompletedV1, {
    consumer: 'system_diagnostic.follow_up',
    agentKey: 'system_diagnostic',
    map: ({ taskId, message, followUps }) =>
      followUps > 0
        ? {
            input: { message, followUps: followUps - 1 },
            entity: { type: 'task', id: taskId },
          }
        : null,
  }),
];
