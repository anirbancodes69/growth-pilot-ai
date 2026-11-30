import { afterEach, describe, expect, it, vi } from 'vitest';

import { webEnv } from './env.js';

describe('console configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('forwards API requests unless switched off', () => {
    expect(webEnv().API_FORWARDING).toBe(true);
    vi.stubEnv('API_FORWARDING', 'false');
    expect(webEnv().API_FORWARDING).toBe(false);
    vi.stubEnv('API_FORWARDING', 'no');
    expect(() => webEnv()).toThrow(/API_FORWARDING/);
  });
});
