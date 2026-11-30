import { describe, expect, it } from 'vitest';

import { contentSecurityPolicy } from './csp.js';

describe('contentSecurityPolicy', () => {
  it('allows scripts only with the nonce', () => {
    const policy = contentSecurityPolicy('abc', false);
    expect(policy).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic';");
    expect(policy).not.toContain('unsafe-eval');
    expect(policy.split('; ').find((part) => part.startsWith('script-src'))).not.toContain(
      'unsafe-inline',
    );
  });

  it('blocks framing, plugins and other origins', () => {
    const policy = contentSecurityPolicy('abc', false);
    for (const directive of [
      "default-src 'self'",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "form-action 'self'",
      "base-uri 'self'",
    ]) {
      expect(policy).toContain(directive);
    }
  });

  it('allows evaluation only in development', () => {
    expect(contentSecurityPolicy('abc', true)).toContain("'unsafe-eval'");
  });
});
