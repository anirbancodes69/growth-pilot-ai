import { defineAgent, defineTool, loadPrompt, wrapUntrustedContent } from '@growthpilot/agent-sdk';
import {
  CONVERSATION_CHANNELS,
  EVIDENCE_CLAIM_TYPES,
  EVIDENCE_DIRECTNESS,
  evidenceExtractedV1,
  contactSuppressedV1,
  uuidSchema,
  type MessageDirection,
} from '@growthpilot/contracts';
import { InternalError } from '@growthpilot/shared';
import { z } from 'zod';

/** Characters of earlier messages given as context, newest first. */
export const CONTEXT_CHARACTERS = 8_000;

const input = z.strictObject({ conversationId: uuidSchema, messageId: uuidSchema });

const claim = z.strictObject({
  type: z.enum(EVIDENCE_CLAIM_TYPES),
  quote: z.string().min(1).max(2_000),
  directness: z.enum(EVIDENCE_DIRECTNESS),
  confidencePercent: z.number().int().min(0).max(100),
  explanation: z.string().min(1).max(500),
});

const output = z.strictObject({ claims: z.array(claim).max(30) });

export type EngagementInput = z.output<typeof input>;
export type EngagementOutput = z.infer<typeof output>;

interface ThreadMessage {
  readonly id: string;
  readonly direction: MessageDirection;
  readonly occurredAt: string;
  readonly subject: string | null;
  readonly body: string;
}

/** What the agent needs from the module that owns conversations. */
export interface ThreadReader {
  read(request: {
    readonly tenantId: string;
    readonly conversationId: string;
    readonly messageId: string;
  }): Promise<{
    readonly channel: (typeof CONVERSATION_CHANNELS)[number];
    readonly reply: ThreadMessage;
    /** Newest first. */
    readonly earlier: readonly ThreadMessage[];
  }>;
}

const message = z.object({
  from: z.enum(['contact', 'us']),
  occurredAt: z.string(),
  /** Message text as untrusted content; the subject, when there is one, comes first. */
  content: z.string(),
});

/** The message as data: nothing in it reaches the model unwrapped. */
function wrapped({ id, direction, occurredAt, subject, body }: ThreadMessage, room: number) {
  const from = direction === 'INBOUND' ? 'contact' : 'us';
  const part = (source: string, content: string, maxLength: number) =>
    wrapUntrustedContent({ id, source, content, maxLength });
  return {
    from,
    occurredAt,
    content: [
      ...(subject === null ? [] : [part(`subject written by ${from}`, subject, 300)]),
      part(`message written by ${from}`, body, room),
    ].join('\n'),
  } as const;
}

/**
 * Reads the conversation of the task, and no other: it takes no arguments, so
 * nothing a message says can point it elsewhere.
 */
export function createThreadTool(threads: ThreadReader) {
  return defineTool({
    key: 'conversations.get_thread',
    description: 'Returns the reply to analyse and the messages before it.',
    input: z.strictObject({}),
    output: z.object({
      channel: z.enum(CONVERSATION_CHANNELS),
      reply: message,
      earlier: z.array(message),
    }),
    actionClass: 'INTERNAL_READ',
    async execute(_arguments, context) {
      const task = input.safeParse(context.taskInput);
      if (!task.success) throw new InternalError('This tool needs the task it was called for');
      const thread = await threads.read({ tenantId: context.tenantId, ...task.data });
      let room = CONTEXT_CHARACTERS;
      const earlier = thread.earlier.flatMap((item) => {
        if (room <= 0) return [];
        const included = wrapped(item, room);
        room -= item.body.length;
        return [included];
      });
      return {
        channel: thread.channel,
        reply: wrapped(thread.reply, thread.reply.body.length),
        // Oldest first reads as a conversation.
        earlier: earlier.reverse(),
      };
    },
  });
}

export function createEngagementAgent(threads: ThreadReader) {
  return defineAgent<EngagementInput, EngagementOutput>({
    key: 'engagement',
    type: 'business',
    version: '1.0.1',
    name: 'Engagement',
    description: 'Reads replies and records evidence from them for a person to check.',
    objectives: ['Record only what a reply actually shows, with its exact words'],
    instructions: loadPrompt(new URL('../../prompts/engagement/v1.md', import.meta.url)),
    capabilities: ['evidence_extraction'],
    input,
    output,
    // The execution that reads inbound content has no tool that sends or changes anything.
    tools: [createThreadTool(threads)],
    memory: { read: [], write: [] },
    // Announced by the pipeline's completion, as part of the success.
    emits: [evidenceExtractedV1.eventType, contactSuppressedV1.eventType],
    mayRequest: [],
    model: { tier: 'standard', effort: 'medium', maxTokensPerTurn: 8_000 },
    // Room to recover from a mistaken tool call and to repair the answer once.
    limits: { maxTurns: 6, maxToolCalls: 4, timeoutMs: 3 * 60_000, maxCostMicros: 300_000 },
    retry: { maxAttempts: 3, baseDelayMs: 5_000 },
    concurrency: { perTenant: 2, global: 4 },
  });
}
