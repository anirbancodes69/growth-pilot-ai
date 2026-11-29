import 'reflect-metadata';

import { randomBytes } from 'node:crypto';

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { activeTraceIds, withSpan } from '@growthpilot/control-plane';

import { AppModule, type AppDependencies } from './app.module.js';
import { ProblemFilter } from './http/problem.filter.js';
import type { ApiRequest } from './http/request.js';
import { nestLogger } from './nest-logger.js';

interface TracedResponse {
  readonly statusCode: number;
  setHeader(name: string, value: string): unknown;
  once(event: 'close', listener: () => void): unknown;
}

/**
 * One span for each API request. Only the method, route pattern and status are
 * recorded: paths, queries, headers and bodies can carry identifiers or secrets.
 */
function requestSpan(request: ApiRequest, response: TracedResponse, next: () => void): void {
  if (request.path.startsWith('/health')) {
    next();
    return;
  }
  void withSpan(
    `HTTP ${request.method}`,
    { attributes: { 'http.request.method': request.method } },
    (span) =>
      new Promise<void>((resolve) => {
        const traceId = activeTraceIds()?.traceId;
        if (traceId) {
          // The identifier a client reports then finds the trace.
          request.traceId = traceId;
          response.setHeader('X-Request-Id', traceId);
        }
        response.once('close', () => {
          const route = request.route?.path;
          if (route) {
            span.updateName(`HTTP ${request.method} ${route}`);
            span.setAttribute('http.route', route);
          }
          span.setAttribute('http.response.status_code', response.statusCode);
          resolve();
        });
        next();
      }),
  );
}

export interface AppOptions {
  /** Number of reverse proxies in front of the API; client IPs are taken from them. */
  readonly trustProxyHops?: number;
}

export async function createApp(
  dependencies: AppDependencies,
  options: AppOptions = {},
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(dependencies), {
    logger: nestLogger(dependencies.logger),
    abortOnError: false,
    // Only JSON is parsed (registered below); form encodings are never accepted.
    bodyParser: false,
  });
  app.disable('x-powered-by');
  app.set('trust proxy', options.trustProxyHops ?? 0);
  app.use(
    (
      request: ApiRequest,
      response: { setHeader(name: string, value: string): unknown },
      next: () => void,
    ) => {
      request.traceId = randomBytes(16).toString('hex');
      response.setHeader('X-Request-Id', request.traceId);
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Cache-Control', 'no-store');
      next();
    },
  );
  app.useBodyParser('json', { limit: '100kb' });
  // After the body parser, so that the span's context reaches the handlers.
  app.use(requestSpan);
  app.setGlobalPrefix('api/v1', { exclude: ['health/live', 'health/ready'] });
  app.useGlobalFilters(new ProblemFilter(dependencies.logger));
  return app;
}
