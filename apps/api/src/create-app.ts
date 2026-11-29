import 'reflect-metadata';

import { randomBytes } from 'node:crypto';

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { AppModule, type AppDependencies } from './app.module.js';
import { ProblemFilter } from './http/problem.filter.js';
import type { ApiRequest } from './http/request.js';
import { nestLogger } from './nest-logger.js';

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
  app.setGlobalPrefix('api/v1', { exclude: ['health/live', 'health/ready'] });
  app.useGlobalFilters(new ProblemFilter(dependencies.logger));
  return app;
}
