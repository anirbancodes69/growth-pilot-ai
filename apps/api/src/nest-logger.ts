import type { LoggerService } from '@nestjs/common';
import type { Logger } from '@growthpilot/shared';

/** Routes NestJS framework logs through the shared structured logger. */
export function nestLogger(logger: Logger): LoggerService {
  const write =
    (level: 'info' | 'warn' | 'error' | 'debug' | 'trace' | 'fatal') =>
    (message: unknown, ...rest: unknown[]) => {
      const context = rest.at(-1);
      logger[level](
        { ...(typeof context === 'string' ? { context } : {}) },
        typeof message === 'string' ? message : JSON.stringify(message),
      );
    };
  return {
    log: write('info'),
    warn: write('warn'),
    error: write('error'),
    debug: write('debug'),
    verbose: write('trace'),
    fatal: write('fatal'),
  };
}
