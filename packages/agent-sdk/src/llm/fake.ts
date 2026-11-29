import type { AssistantTurn, CompletionRequest, LlmProvider, ToolCall, Usage } from './types.js';

export interface FakeReply {
  readonly toolCalls?: readonly { name: string; input: unknown; id?: string }[];
  /** Final answer; objects are serialised to JSON. */
  readonly answer?: unknown;
  readonly stopReason?: AssistantTurn['stopReason'];
  readonly refusalCategory?: string;
  readonly usage?: Partial<Usage>;
}

export type FakeScript =
  | readonly (FakeReply | Error)[]
  | ((request: CompletionRequest) => FakeReply | Error | Promise<FakeReply>);

/** Builds the turn a provider would return for a scripted reply. */
export function fakeTurn(reply: FakeReply, request: CompletionRequest): AssistantTurn {
  // Call IDs are unique within a conversation.
  const prefix = `call_${String(request.turns.length)}`;
  const toolCalls: ToolCall[] = (reply.toolCalls ?? []).map((call, index) => ({
    id: call.id ?? `${prefix}_${String(index)}`,
    name: call.name,
    input: call.input,
  }));
  const text =
    reply.answer === undefined
      ? ''
      : typeof reply.answer === 'string'
        ? reply.answer
        : JSON.stringify(reply.answer);
  const content = [
    ...(text ? [{ type: 'text', text }] : []),
    ...toolCalls.map((call) => ({ type: 'tool_use', ...call })),
  ];
  const stopReason = reply.stopReason ?? (toolCalls.length > 0 ? 'tool_use' : 'end_turn');
  return {
    type: 'assistant',
    content: JSON.stringify(content),
    text,
    toolCalls,
    stopReason,
    model: request.model,
    usage: {
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      ...reply.usage,
    },
    ...(stopReason === 'refusal' ? { refusalCategory: reply.refusalCategory ?? null } : {}),
  };
}

/** Scripted provider for tests: no network, deterministic, records every request. */
export function createFakeProvider(
  script: FakeScript,
): LlmProvider & { readonly requests: CompletionRequest[] } {
  const requests: CompletionRequest[] = [];
  let next = 0;
  return {
    name: 'fake',
    requests,
    async complete(request, signal) {
      signal.throwIfAborted();
      // Copy: the caller keeps appending to its own array.
      requests.push(structuredClone(request));
      const reply = typeof script === 'function' ? await script(request) : script[next++];
      if (!reply)
        throw new Error(`Fake provider has no reply for request ${String(requests.length)}`);
      if (reply instanceof Error) throw reply;
      return fakeTurn(reply, request);
    },
  };
}
