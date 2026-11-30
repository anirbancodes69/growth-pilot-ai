import type { Logger } from '@growthpilot/shared';
import pg from 'pg';

const LOCK = 'growthpilot:scheduler';

export interface Leadership {
  /** Takes or confirms leadership. False while another instance leads. */
  check(): Promise<boolean>;
  /** Releases leadership at once. */
  release(): Promise<void>;
}

/**
 * Leader election with a session-level advisory lock on a connection of its own.
 * PostgreSQL releases the lock when the connection ends, so a dead leader is
 * replaced without any timeout to tune.
 */
export function createLeadership(connectionString: string, logger: Logger): Leadership {
  let client: pg.Client | undefined;
  let leading = false;
  let busy: Promise<boolean> | undefined;

  const drop = async () => {
    const old = client;
    client = undefined;
    if (leading) logger.warn('scheduler leadership ended');
    leading = false;
    await old?.end().catch(() => undefined);
  };

  const attempt = async (): Promise<boolean> => {
    try {
      if (!client) {
        const next = new pg.Client({ connectionString, connectionTimeoutMillis: 2_000 });
        next.on('error', (error) => {
          logger.warn({ err: error }, 'leader connection error');
          if (client === next) void drop();
        });
        await next.connect();
        client = next;
      }
      if (leading) {
        await client.query('select 1');
        return true;
      }
      const result = await client.query<{ locked: boolean }>(
        'select pg_try_advisory_lock(hashtext($1)) as locked',
        [LOCK],
      );
      leading = result.rows[0]?.locked === true;
      if (leading) logger.info('this instance leads the scheduler');
      return leading;
    } catch (error) {
      logger.warn({ err: error }, 'could not check scheduler leadership');
      await drop();
      return false;
    }
  };

  return {
    check() {
      busy ??= attempt().finally(() => {
        busy = undefined;
      });
      return busy;
    },
    async release() {
      await busy;
      await drop();
    },
  };
}
