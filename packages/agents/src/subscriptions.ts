import { defineSubscription, type Subscription } from '@growthpilot/agent-sdk';
import { diagnosticCompletedV1, replyReceivedV1 } from '@growthpilot/contracts';

/**
 * Which events create which tasks (docs/ORCHESTRATION.md §4). Versioned with the
 * agents.
 */
export const SUBSCRIPTIONS: readonly Subscription[] = [
  // Each reply is its own chain of work, read once.
  defineSubscription(replyReceivedV1, {
    consumer: 'engagement.reply',
    agentKey: 'engagement',
    chain: 'start',
    map: ({ conversationId, messageId }) => ({
      input: { conversationId, messageId },
      entity: { type: 'message', id: messageId },
    }),
  }),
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
