import { tenantSlugSchema } from '@growthpilot/contracts';
import { describe, expect, it } from 'vitest';

import { slugify } from './slug.js';

describe('slugify', () => {
  it.each([
    ['Acme Software', 'acme-software'],
    ['  Café  Déjà-Vu!! ', 'cafe-deja-vu'],
    ['A&B (India) Pvt. Ltd.', 'a-b-india-pvt-ltd'],
    ['---', ''],
    ['कंपनी', ''],
  ])('turns %j into %j', (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it('always yields a valid slug or nothing, even when truncated at a separator', () => {
    const slug = slugify(`${'a'.repeat(47)} tail`);
    expect(tenantSlugSchema.safeParse(slug).success).toBe(true);
  });
});
