// Exercises the real SDK against a stub transport: no network, no API key.
import { ExternalServiceError, RateLimitedError } from '@growthpilot/shared';
import { describe, expect, it } from 'vitest';

import { ModelRequestError } from '../errors.js';
import { createAnthropicProvider, toTurn } from './anthropic.js';
import type { CompletionRequest } from './types.js';

const request: CompletionRequest = {
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  maxTokens: 1_000,
  system: 'system text',
  tools: [{ name: 'crm__find', description: 'find', inputSchema: { type: 'object' } }],
  outputSchema: { type: 'object', properties: {}, additionalProperties: false },
  turns: [
    { type: 'user', text: 'go' },
    {
      type: 'assistant',
      content:
        '[{"type":"thinking","thinking":"","signature":"sig"},{"type":"tool_use","id":"t1","name":"crm__find","input":{"z":1,"a":2}}]',
      text: '',
      toolCalls: [{ id: 't1', name: 'crm__find', input: { z: 1, a: 2 } }],
      stopReason: 'tool_use',
      model: 'claude-sonnet-5-5',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
    { type: 'tool_results', results: [{ callId: 't1', content: '{}', isError: false }] },
  ],
};

type Block = Record<string, unknown> & { type: string };

function sse(blocks: Block[], stopReason: string, extra: Record<string, unknown> = {}) {
  const events: [string, unknown][] = [
    [
      'message_start',
      {
        type: 'message_start',
        message: {
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-5-5',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: {
            input_tokens: 11,
            output_tokens: 0,
            cache_read_input_tokens: 7,
            cache_creation_input_tokens: 3,
          },
        },
      },
    ],
    ...blocks.flatMap((block, index): [string, unknown][] => {
      const start =
        block.type === 'text'
          ? { type: 'text', text: '' }
          : block.type === 'tool_use'
            ? { ...block, input: {} }
            : block;
      const delta =
        block.type === 'text'
          ? { type: 'text_delta', text: block['text'] }
          : block.type === 'tool_use'
            ? { type: 'input_json_delta', partial_json: JSON.stringify(block['input']) }
            : undefined;
      return [
        ['content_block_start', { type: 'content_block_start', index, content_block: start }],
        ...(delta
          ? ([['content_block_delta', { type: 'content_block_delta', index, delta }]] as [
              string,
              unknown,
            ][])
          : []),
        ['content_block_stop', { type: 'content_block_stop', index }],
      ];
    }),
    [
      'message_delta',
      {
        type: 'message_delta',
        delta: { stop_reason: stopReason, stop_sequence: null, ...extra },
        usage: { output_tokens: 5 },
      },
    ],
    ['message_stop', { type: 'message_stop' }],
  ];
  const body = events
    .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('');
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

function provider(respond: () => Response) {
  const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const stub: typeof fetch = (input, init) => {
    sent.push({
      url: input instanceof Request ? input.url : String(input),
      headers: new Headers(init?.headers),
      body: JSON.parse(init?.body as string) as Record<string, unknown>,
    });
    return Promise.resolve(respond());
  };
  return {
    sent,
    llm: createAnthropicProvider({ apiKey: 'test-key', fetch: stub, maxRetries: 0 }),
  };
}

const signal = () => new AbortController().signal;
const ok = () => sse([{ type: 'text', text: '{"a":1}' }], 'end_turn');

describe('Anthropic provider request', () => {
  it('sends the layout current models require', async () => {
    const { llm, sent } = provider(ok);
    await llm.complete(request, signal());
    const [call] = sent;
    expect(call?.url).toContain('/v1/messages');
    expect(call?.body).toMatchObject({
      model: 'claude-sonnet-5-5',
      stream: true,
      max_tokens: 1_000,
      tool_choice: { type: 'auto' },
      output_config: { effort: 'medium', format: { type: 'json_schema' } },
      cache_control: { type: 'ephemeral' },
      system: [{ type: 'text', text: 'system text', cache_control: { type: 'ephemeral' } }],
      tools: [{ name: 'crm__find', eager_input_streaming: true }],
      fallbacks: 'default',
    });
    expect(call?.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    for (const forbidden of ['temperature', 'top_p', 'top_k', 'thinking']) {
      expect(call?.body).not.toHaveProperty(forbidden);
    }
  });

  it('replays earlier turns verbatim, including reasoning blocks and key order', async () => {
    const { llm, sent } = provider(ok);
    await llm.complete(request, signal());
    const messages = sent[0]?.body['messages'] as { role: string; content: unknown }[];
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
    const assistant = request.turns[1];
    expect(JSON.stringify(messages[1]?.content)).toBe(
      assistant?.type === 'assistant' ? assistant.content : '',
    );
    expect(messages[2]?.content).toEqual([
      { type: 'tool_result', tool_use_id: 't1', content: '{}', is_error: false },
    ]);
  });

  it.each([
    ['claude-haiku-5-5', false, true],
    ['claude-haiku-4-5', false, false],
    ['claude-opus-5-5', true, true],
  ])('adapts to %s', async (model, fallback, effort) => {
    const { llm, sent } = provider(ok);
    await llm.complete({ ...request, model }, signal());
    expect('fallbacks' in (sent[0]?.body ?? {})).toBe(fallback);
    expect('effort' in (sent[0]?.body['output_config'] as object)).toBe(effort);
  });
});

describe('Anthropic provider response', () => {
  it('extracts tool calls and usage', async () => {
    const { llm } = provider(() =>
      sse([{ type: 'tool_use', id: 't9', name: 'crm__find', input: { name: 'x' } }], 'tool_use'),
    );
    await expect(llm.complete(request, signal())).resolves.toMatchObject({
      stopReason: 'tool_use',
      toolCalls: [{ id: 't9', name: 'crm__find', input: { name: 'x' } }],
      usage: { inputTokens: 11, outputTokens: 5, cacheReadTokens: 7, cacheWriteTokens: 3 },
      model: 'claude-sonnet-5-5',
    });
  });

  it('reports a refusal with its category', async () => {
    const { llm } = provider(() =>
      sse([], 'refusal', { stop_details: { type: 'refusal', category: 'cyber' } }),
    );
    await expect(llm.complete(request, signal())).resolves.toMatchObject({
      stopReason: 'refusal',
      refusalCategory: 'cyber',
    });
  });

  const failure =
    (status: number, headers: Record<string, string> = {}) =>
    () =>
      new Response(JSON.stringify({ type: 'error', error: { type: 'x', message: 'nope' } }), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
      });

  it('marks rate limits retryable with the requested delay', async () => {
    const { llm } = provider(failure(429, { 'retry-after': '7' }));
    await expect(llm.complete(request, signal())).rejects.toMatchObject({
      name: RateLimitedError.name,
      retryable: true,
      retryAfterMs: 7_000,
    });
  });

  it.each([500, 503, 529])('marks HTTP %i retryable', async (status) => {
    const { llm } = provider(failure(status));
    await expect(llm.complete(request, signal())).rejects.toBeInstanceOf(ExternalServiceError);
  });

  it.each([400, 401, 403, 404])('marks HTTP %i not retryable', async (status) => {
    const { llm } = provider(failure(status));
    await expect(llm.complete(request, signal())).rejects.toMatchObject({
      name: ModelRequestError.name,
      retryable: false,
    });
  });

  it('marks connection failures retryable', async () => {
    const llm = createAnthropicProvider({
      apiKey: 'k',
      maxRetries: 0,
      fetch: () => Promise.reject(new TypeError('fetch failed')),
    });
    await expect(llm.complete(request, signal())).rejects.toMatchObject({ retryable: true });
  });

  it('reports cancellation with the caller’s reason', async () => {
    const controller = new AbortController();
    controller.abort(new Error('task cancelled'));
    const { llm } = provider(ok);
    await expect(llm.complete(request, controller.signal)).rejects.toThrow('task cancelled');
  });
});

describe('billing', () => {
  const usage = (input: number, output: number) => ({
    input_tokens: input,
    output_tokens: output,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  });
  const message = (overrides: Record<string, unknown>) =>
    toTurn({
      model: 'claude-opus-5',
      stop_reason: 'end_turn',
      content: [],
      usage: usage(400, 60),
      ...overrides,
    } as unknown as Parameters<typeof toTurn>[0]);
  const fallback = (category: string | null) => ({
    type: 'fallback',
    from: { model: 'claude-sonnet-5-5' },
    to: { model: 'claude-opus-5' },
    trigger: { type: 'refusal', category },
  });
  const iterations = (declinedOutput: number) => [
    { type: 'message', model: 'claude-sonnet-5-5', ...usage(500, declinedOutput) },
    { type: 'fallback_message', model: 'claude-opus-5', ...usage(400, 60) },
  ];
  const billedModels = (category: string | null, declinedOutput = 0) =>
    message({
      content: [fallback(category)],
      usage: { ...usage(400, 60), iterations: iterations(declinedOutput) },
    }).billing?.map((attempt) => attempt.model);

  it('is the turn’s own usage when only one call was made', () => {
    expect(message({}).billing).toBeUndefined();
  });

  it('charges each fallback attempt at its own model', () => {
    expect(billedModels('bio')).toEqual(['claude-sonnet-5-5', 'claude-opus-5']);
  });

  it('does not charge an attempt that declined before output in an unbilled category', () => {
    expect(billedModels('cyber')).toEqual(['claude-opus-5']);
    expect(billedModels(null)).toEqual(['claude-opus-5']);
  });

  it('charges a declined attempt that had already produced output', () => {
    expect(billedModels('cyber', 12)).toEqual(['claude-sonnet-5-5', 'claude-opus-5']);
  });

  it.each([
    ['cyber', []],
    ['reasoning_extraction', undefined],
  ])('bills a plain refusal in category %s correctly', (category, expected) => {
    const turn = message({
      stop_reason: 'refusal',
      stop_details: { type: 'refusal', category },
      usage: usage(400, 0),
    });
    expect(turn.billing).toEqual(expected);
  });
});
