// Spans for work that crosses processes through PostgreSQL (docs/OBSERVABILITY.md
// §3). The trace context is stored with tasks and events, so a whole workflow run
// is one trace. Without a configured SDK every call here does nothing.
import {
  context,
  isSpanContextValid,
  SpanStatusCode,
  trace,
  TraceFlags,
  type Attributes,
  type Span,
} from '@opentelemetry/api';

const tracer = () => trace.getTracer('growthpilot');

/** W3C trace context: version-traceid-spanid-flags. */
const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

/** The active span's context, in the form stored with tasks and events. */
export function currentTraceparent(): string | null {
  const active = trace.getActiveSpan()?.spanContext();
  if (!active || !isSpanContextValid(active)) return null;
  const flags = (active.traceFlags & TraceFlags.SAMPLED).toString(16).padStart(2, '0');
  return `00-${active.traceId}-${active.spanId}-${flags}`;
}

/** The identifiers of the active span, for log records. */
export function activeTraceIds(): { traceId: string; spanId: string } | undefined {
  const active = trace.getActiveSpan()?.spanContext();
  return active && isSpanContextValid(active)
    ? { traceId: active.traceId, spanId: active.spanId }
    : undefined;
}

function parentContext(traceparent: string | null | undefined) {
  const match = TRACEPARENT.exec(traceparent ?? '');
  const [, traceId, spanId, flags] = match ?? [];
  if (!traceId || !spanId || !flags) return context.active();
  const remote = { traceId, spanId, traceFlags: parseInt(flags, 16), isRemote: true };
  return isSpanContextValid(remote)
    ? trace.setSpanContext(context.active(), remote)
    : context.active();
}

export interface SpanOptions {
  readonly attributes?: Attributes;
  /** Continue a stored trace instead of the active one. */
  readonly parent?: string | null | undefined;
}

/**
 * Runs `work` inside a span. Only the error's class is recorded: messages can
 * carry data that does not belong in a trace.
 */
export function withSpan<T>(
  name: string,
  options: SpanOptions,
  work: (span: Span) => Promise<T>,
): Promise<T> {
  const parent = options.parent === undefined ? context.active() : parentContext(options.parent);
  return tracer().startActiveSpan(
    name,
    { attributes: options.attributes ?? {} },
    parent,
    async (span) => {
      try {
        return await work(span);
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        span.setAttribute(
          'error.type',
          error instanceof Error ? error.constructor.name : typeof error,
        );
        throw error;
      } finally {
        span.end();
      }
    },
  );
}
