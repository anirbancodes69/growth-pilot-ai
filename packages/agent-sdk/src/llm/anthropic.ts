import Anthropic from '@anthropic-ai/sdk';
import { ExternalServiceError, RateLimitedError, TimeoutError } from '@growthpilot/shared';

import { ModelRequestError } from '../errors.js';
import type {
  AssistantTurn,
  Attempt,
  CompletionRequest,
  LlmProvider,
  StopReason,
  Turn,
  Usage,
} from './types.js';

type BetaParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type BetaMessage = Anthropic.Beta.Messages.BetaMessage;

/** Models for which the API can retry a declined request on another model. */
const REFUSAL_FALLBACK_MODELS = /^claude-(opus-5(-5)?|sonnet-5-5|fable-5-[12])$/;
const REFUSAL_FALLBACK_BETA = 'server-side-fallback-2026-07-01';
/** Models that reject the `effort` setting. */
const WITHOUT_EFFORT = /^claude-(haiku-4|sonnet-4-5)/;

export interface AnthropicProviderOptions {
  readonly apiKey: string;
  /** Per request, including the SDK's own retries. */
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  /**
   * Let the API re-run a declined request on a fallback model (default true,
   * only for models that support it). The model that answered is recorded.
   */
  readonly refusalFallback?: boolean;
  /** Test hook. */
  readonly fetch?: typeof fetch;
}

function toMessages(turns: readonly Turn[]): Anthropic.Beta.Messages.BetaMessageParam[] {
  return turns.map((turn): Anthropic.Beta.Messages.BetaMessageParam => {
    switch (turn.type) {
      case 'user':
        return { role: 'user', content: turn.text };
      case 'assistant':
        // Verbatim: reasoning blocks are only valid in the conversation that produced them.
        return {
          role: 'assistant',
          content: JSON.parse(turn.content) as Anthropic.Beta.Messages.BetaContentBlockParam[],
        };
      case 'tool_results':
        // All results of a turn go back together, in one message.
        return {
          role: 'user',
          content: turn.results.map((result) => ({
            type: 'tool_result' as const,
            tool_use_id: result.callId,
            content: result.content,
            is_error: result.isError,
          })),
        };
    }
  });
}

export function buildParams(request: CompletionRequest, refusalFallback: boolean): BetaParams {
  return {
    model: request.model,
    max_tokens: request.maxTokens,
    // Cached prefix: tools, then the system instructions.
    system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
    ...(request.tools.length === 0
      ? {}
      : {
          tools: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema,
            eager_input_streaming: true,
          })),
          // Forcing a tool call is rejected by current models.
          tool_choice: { type: 'auto' as const },
        }),
    output_config: {
      ...(WITHOUT_EFFORT.test(request.model) ? {} : { effort: request.effort }),
      format: { type: 'json_schema', schema: request.outputSchema },
    },
    // Also cache the growing conversation.
    cache_control: { type: 'ephemeral' },
    messages: toMessages(request.turns),
    ...(refusalFallback && REFUSAL_FALLBACK_MODELS.test(request.model)
      ? { betas: [REFUSAL_FALLBACK_BETA], fallbacks: 'default' as const }
      : {}),
  };
}

const STOP_REASONS: Partial<Record<string, StopReason>> = {
  end_turn: 'end_turn',
  tool_use: 'tool_use',
  max_tokens: 'max_tokens',
  refusal: 'refusal',
};

/** Refusal categories billed even when nothing was produced (verified 2026-11-30). */
const BILLED_EMPTY_REFUSALS: ReadonlySet<string> = new Set([
  'bio',
  'frontier_llm',
  'reasoning_extraction',
]);

const toUsage = (usage: {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}): Usage => ({
  inputTokens: usage.input_tokens,
  outputTokens: usage.output_tokens,
  cacheReadTokens: usage.cache_read_input_tokens ?? 0,
  cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
});

/**
 * The model calls to be paid for. `usage.iterations` records each attempt of a
 * fallback; an attempt that declined before producing anything is billed only
 * for some refusal categories. When the category cannot be told, it is counted.
 */
function billedAttempts(message: BetaMessage): Attempt[] | undefined {
  const attempts = (message.usage.iterations ?? []).flatMap((iteration) =>
    iteration.type === 'message' || iteration.type === 'fallback_message' ? [iteration] : [],
  );
  const refused = message.stop_reason === 'refusal';
  if (attempts.length === 0) {
    if (!refused || message.usage.output_tokens > 0) return undefined;
    const category = message.stop_details?.category ?? null;
    return category !== null && BILLED_EMPTY_REFUSALS.has(category) ? undefined : [];
  }
  const handovers = message.content.flatMap((block) => (block.type === 'fallback' ? [block] : []));
  return attempts.flatMap((attempt, index) => {
    const model = attempt.model ?? message.model;
    const billed = { model, usage: toUsage(attempt) };
    const last = index === attempts.length - 1;
    if (attempt.output_tokens > 0 || (last && !refused)) return [billed];
    const category = last
      ? (message.stop_details?.category ?? null)
      : handovers[index]?.trigger.category;
    if (category === undefined) return [billed];
    return category !== null && BILLED_EMPTY_REFUSALS.has(category) ? [billed] : [];
  });
}

export function toTurn(message: BetaMessage): AssistantTurn {
  // After a fallback, text before the switch belongs to the model that declined.
  const switched = message.content.findLastIndex((block) => block.type === 'fallback');
  const answer = message.content.slice(switched + 1);
  const billing = billedAttempts(message);
  return {
    type: 'assistant',
    content: JSON.stringify(message.content),
    text: answer.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(''),
    toolCalls: answer.flatMap((block) =>
      block.type === 'tool_use' ? [{ id: block.id, name: block.name, input: block.input }] : [],
    ),
    stopReason: STOP_REASONS[message.stop_reason ?? ''] ?? 'other',
    model: message.model,
    usage: toUsage(message.usage),
    ...(billing === undefined ? {} : { billing }),
    ...(message.stop_reason === 'refusal'
      ? { refusalCategory: message.stop_details?.category ?? null }
      : {}),
  };
}

/** Translates SDK errors into retryable and non-retryable platform errors. */
export function mapError(error: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) return signal.reason;
  if (error instanceof Anthropic.RateLimitError) {
    const seconds = Number(error.headers.get('retry-after'));
    return new RateLimitedError('Model provider rate limit', {
      cause: error,
      ...(seconds > 0 ? { retryAfterMs: seconds * 1_000 } : {}),
    });
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new TimeoutError('Model request timed out', { cause: error });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new ExternalServiceError('Cannot reach the model provider', { cause: error });
  }
  if (error instanceof Anthropic.APIError) {
    const status = error.status as number | undefined;
    // An error event inside a stream has no HTTP status.
    if (status === undefined || status >= 500 || status === 408 || status === 409) {
      return new ExternalServiceError(`Model provider error ${String(status ?? 'in stream')}`, {
        cause: error,
      });
    }
    return new ModelRequestError(`Model request rejected (${String(status)})`, { cause: error });
  }
  if (error instanceof Anthropic.AnthropicError) {
    // For example a streamed tool input that could not be parsed.
    return new ExternalServiceError('Model response could not be read', { cause: error });
  }
  return error;
}

export function createAnthropicProvider(options: AnthropicProviderOptions): LlmProvider {
  const client = new Anthropic({
    apiKey: options.apiKey,
    ...(options.timeoutMs === undefined ? {} : { timeout: options.timeoutMs }),
    ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  const refusalFallback = options.refusalFallback ?? true;

  return {
    name: 'anthropic',
    async complete(request, signal) {
      try {
        // Streaming avoids HTTP timeouts on long answers.
        const stream = client.beta.messages.stream(buildParams(request, refusalFallback), {
          signal,
        });
        return toTurn(await stream.finalMessage());
      } catch (error) {
        throw mapError(error, signal);
      }
    },
  };
}
