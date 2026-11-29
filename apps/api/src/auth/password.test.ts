import { describe, expect, it } from 'vitest';

import { hashPassword, needsRehash, PASSWORD_PARAMETERS, verifyPassword } from './password.js';

describe('password hashing', () => {
  it('uses argon2id with at least the OWASP minimum parameters', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[^$]{22}\$[^$]{43}$/);
    expect(PASSWORD_PARAMETERS.memory).toBeGreaterThanOrEqual(19_456);
  });

  it('verifies the right password only', async () => {
    const stored = await hashPassword('correct horse battery');
    await expect(verifyPassword('correct horse battery', stored)).resolves.toBe(true);
    await expect(verifyPassword('correct horse batterz', stored)).resolves.toBe(false);
    await expect(verifyPassword('', stored)).resolves.toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same password!')).not.toBe(await hashPassword('same password!'));
  });

  it('treats visually identical Unicode forms as the same password', async () => {
    const stored = await hashPassword('caf\u00E9 passphrase');
    await expect(verifyPassword('cafe\u0301 passphrase', stored)).resolves.toBe(true);
  });

  it.each(['', 'plaintext', '$argon2i$v=19$m=1,t=1,p=1$YWJj$YWJj'])(
    'rejects the stored value %j',
    async (stored) => {
      await expect(verifyPassword('anything', stored)).resolves.toBe(false);
    },
  );

  it('flags hashes made with other parameters', async () => {
    const weak = await hashPassword('pw', { memory: 8_192, passes: 1, parallelism: 1 });
    await expect(verifyPassword('pw', weak)).resolves.toBe(true);
    expect(needsRehash(weak)).toBe(true);
    expect(needsRehash(await hashPassword('pw'))).toBe(false);
  });
});
