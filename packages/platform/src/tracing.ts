import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';

export interface TracingOptions {
  readonly service: string;
  readonly version: string;
  readonly environment: string;
  /** OTLP/HTTP collector, for example http://otel-collector:4318. Unset: tracing is off. */
  readonly endpoint: string | undefined;
}

export interface Tracing {
  readonly enabled: boolean;
  /** Sends what is still buffered. Never fails. */
  shutdown(): Promise<void>;
}

/**
 * Turns on span export for this process (ADR-0014). Application code creates
 * spans through `@opentelemetry/api`, which does nothing until this is called.
 * Call once, before any work starts.
 */
export function startTracing(options: TracingOptions): Tracing {
  const { endpoint } = options;
  if (!endpoint) return { enabled: false, shutdown: () => Promise.resolve() };
  const provider = new TracerProvider({
    resource: resourceFromAttributes({
      'service.name': options.service,
      'service.version': options.version,
      'deployment.environment.name': options.environment,
    }),
    spanProcessors: [
      new BatchSpanProcessor({
        // A slow or absent collector must not hold the process up.
        exporter: new OTLPTraceExporter({
          url: `${endpoint.replace(/\/+$/, '')}/v1/traces`,
          timeoutMillis: 3_000,
        }),
      }),
    ],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(provider);
  return {
    enabled: true,
    async shutdown() {
      await provider.shutdown().catch(() => undefined);
    },
  };
}
