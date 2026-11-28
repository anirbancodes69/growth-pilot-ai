import 'reflect-metadata';

import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { AppModule, type AppDependencies } from './app.module.js';
import { nestLogger } from './nest-logger.js';

export async function createApp(dependencies: AppDependencies): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(dependencies), {
    logger: nestLogger(dependencies.logger),
    abortOnError: false,
  });
  app.disable('x-powered-by');
  return app;
}
