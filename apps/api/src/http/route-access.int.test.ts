// SEC-AC-3: every route declares who may call it, and undeclared routes are refused.
import { Controller, Get, RequestMethod, type Type } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { createLogger } from '@growthpilot/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../app.module.js';
import { startHarness, type Harness } from '../testing/harness.js';
import { unusedInfrastructure } from '../testing/unused.js';
import { ACCESS_METADATA, type Access } from './access.js';
import { ProblemFilter } from './problem.filter.js';

/** Adding a public route is a deliberate decision: list it here. */
const PUBLIC_ROUTES = [
  'AuthController.login',
  'AuthController.register',
  'HealthController.live',
  'HealthController.ready',
];

interface Route {
  readonly name: string;
  readonly access: Access | undefined;
}

describe('route access declarations', () => {
  let harness: Harness;
  let routes: Route[];

  beforeAll(async () => {
    harness = await startHarness();
    routes = [...harness.app.get(ModulesContainer).values()].flatMap((module) =>
      [...module.controllers.values()].flatMap((wrapper) => {
        const type = wrapper.metatype as Type;
        const prototype = type.prototype as Record<string, unknown>;
        return Object.getOwnPropertyNames(prototype).flatMap((property) => {
          const handler = prototype[property];
          if (typeof handler !== 'function') return [];
          const method = Reflect.getMetadata('method', handler) as RequestMethod | undefined;
          if (method === undefined) return [];
          const access = (Reflect.getMetadata(ACCESS_METADATA, handler) ??
            Reflect.getMetadata(ACCESS_METADATA, type)) as Access | undefined;
          return [{ name: `${type.name}.${property}`, access }];
        });
      }),
    );
  });

  afterAll(async () => {
    await harness.close();
  });

  it('finds the routes', () => {
    expect(routes.length).toBeGreaterThanOrEqual(9);
  });

  it('is declared on every route', () => {
    expect(routes.filter((route) => !route.access).map((route) => route.name)).toEqual([]);
  });

  it('makes only the listed routes public', () => {
    const open = routes.filter((route) => route.access?.kind === 'public').map((r) => r.name);
    expect(open.sort()).toEqual(PUBLIC_ROUTES);
  });

  it('refuses an undeclared route at runtime', async () => {
    const logger = createLogger({ service: 'api', env: 'test', version: '0', level: 'silent' });
    @Controller('undeclared')
    class UndeclaredController {
      @Get()
      leak() {
        return { secret: true };
      }
    }
    const module = await Test.createTestingModule({
      imports: [
        AppModule.register({
          ...unusedInfrastructure(),
          healthChecks: [],
          logger,
        }),
      ],
      controllers: [UndeclaredController],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    app.useGlobalFilters(new ProblemFilter(logger));
    await app.init();
    try {
      const response = await request(app.getHttpServer() as Parameters<typeof request>[0])
        .get('/undeclared')
        .expect(403);
      expect(response.text).not.toContain('secret');
    } finally {
      await app.close();
    }
  });
});
