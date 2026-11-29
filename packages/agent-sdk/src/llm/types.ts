import type { JsonSchema } from '../schema.js';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface ToolCall {
  readonly id: string;
  /** Model-facing tool name (see `toolName`). */
  readonly name: string;
  readonly input: unknown;
}

export interface ToolResult {
  readonly callId: string;
  readonly content: string;
  readonly isError: boolean;
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

/** One billed model call. A provider fallback can make several for one turn. */
export interface Attempt {
  readonly model: string;
  readonly usage: Usage;
}

/** One turn of a conversation, in a form that can be stored and replayed. */
export type Turn =
  | { readonly type: 'user'; readonly text: string; readonly repair?: boolean }
  | {
      readonly type: 'assistant';
      /**
       * The provider's content exactly as returned, as a JSON string so that key
       * order survives storage. Replayed verbatim; never edited.
       */
      readonly content: string;
      readonly text: string;
      readonly toolCalls: readonly ToolCall[];
      readonly stopReason: StopReason;
      /** The model that produced the turn (may differ after a provider fallback). */
      readonly model: string;
      /** Of the call that produced the turn. */
      readonly usage: Usage;
      /** Everything to be paid for, when that is more than `usage`. */
      readonly billing?: readonly Attempt[];
      readonly refusalCategory?: string | null;
    }
  | { readonly type: 'tool_results'; readonly results: readonly ToolResult[] };

export type AssistantTurn = Extract<Turn, { type: 'assistant' }>;

export type StopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

export interface ToolDescription {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
}

export interface CompletionRequest {
  readonly model: string;
  readonly effort: Effort;
  readonly maxTokens: number;
  /** Stable for a whole agent version, so it can be cached. */
  readonly system: string;
  /** Sorted by name, for the same reason. */
  readonly tools: readonly ToolDescription[];
  readonly turns: readonly Turn[];
  readonly outputSchema: JsonSchema;
}

/** The model behind the agent loop. Implementations are replaceable (ADR-0009). */
export interface LlmProvider {
  readonly name: string;
  complete(request: CompletionRequest, signal: AbortSignal): Promise<AssistantTurn>;
}
