import { EventEmitter } from 'node:events';

import { createLogger } from '@growthpilot/shared';
import { waitFor } from '@growthpilot/testing';
import { describe, expect, it } from 'vitest';

import { registerShutdown } from './shutdown.js';

const logger = createLogger({ service: 't', env: 'test', version: '0', level: 'silent' });

function setup(tasks: (() => Promise<void> | void)[], timeoutMs?: number) {
  const signals = new EventEmitter();
  const exits: number[] = [];
  registerShutdown({
    logger,
    tasks,
    signals: signals as unknown as NodeJS.Process,
    exit: (code) => void exits.push(code),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  return { signals, exits };
}

describe('registerShutdown', () => {
  it('runs tasks in order once and exits 0', async () => {
    const order: number[] = [];
    const { signals, exits } = setup([() => void order.push(1), () => void order.push(2)]);
    signals.emit('SIGTERM');
    signals.emit('SIGINT');
    await waitFor(() => exits.length > 0);
    expect(order).toEqual([1, 2]);
    expect(exits).toEqual([0]);
  });

  it('continues after a failing task and exits 1', async () => {
    let ran = false;
    const { signals, exits } = setup([
      () => Promise.reject(new Error('boom')),
      () => void (ran = true),
    ]);
    signals.emit('SIGTERM');
    await waitFor(() => exits.length > 0);
    expect(ran).toBe(true);
    expect(exits).toEqual([1]);
  });

  it('forces exit when a task hangs', async () => {
    const { signals, exits } = setup([() => new Promise<void>(() => undefined)], 10);
    signals.emit('SIGTERM');
    await waitFor(() => exits.length > 0);
    expect(exits).toEqual([1]);
  });
});
