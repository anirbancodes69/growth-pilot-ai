import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { agentManifest, defineAgent } from './agent.js';
import { promptFromText } from './prompt.js';
import { exampleAgent, lookup, save } from './testing/example-agent.js';
import { defineTool, toolName } from './tools.js';

describe('defineAgent', () => {
  it.each([
    ['a bad key', { key: 'Bad Key' }],
    ['a bad version', { version: '1' }],
    ['duplicate tools', { tools: [lookup, lookup] }],
    ['no objectives', { objectives: [] }],
    ['a zero turn limit', { limits: { ...exampleAgent.limits, maxTurns: 0 } }],
    ['a simulated business agent', { simulate: () => ({ answer: {} }) }],
    ['an unusable output schema', { output: z.record(z.string(), z.string()) }],
  ])('rejects %s', (_label, change) => {
    expect(() =>
      defineAgent({ ...exampleAgent, ...(change as Partial<typeof exampleAgent>) }),
    ).toThrow(TypeError);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(exampleAgent)).toBe(true);
  });
});

describe('agentManifest', () => {
  const manifest = () => JSON.stringify(agentManifest(exampleAgent));

  it('is stable', () => {
    expect(manifest()).toBe(manifest());
  });

  it.each([
    ['instructions', { instructions: promptFromText('Different.') }],
    ['objectives', { objectives: ['Other'] }],
    ['tools', { tools: [lookup] }],
    ['model', { model: { ...exampleAgent.model, tier: 'deep' as const } }],
    ['limits', { limits: { ...exampleAgent.limits, maxTurns: 7 } }],
    ['output', { output: z.object({ other: z.string() }) }],
  ])('changes when the %s change', (_label, change) => {
    expect(JSON.stringify(agentManifest({ ...exampleAgent, ...change }))).not.toBe(manifest());
  });
});

describe('defineTool', () => {
  it('marks reading tools idempotent and writing tools not', () => {
    expect(lookup.idempotent).toBe(true);
    expect(save.idempotent).toBe(false);
  });

  it.each(['NoDots', 'a.b.c', 'crm.Upsert', 'crm__x.y', '.x', `a.${'b'.repeat(70)}`])(
    'rejects the key %j',
    (key) => {
      expect(() => defineTool({ ...save, key })).toThrow(TypeError);
    },
  );

  it('maps keys to model tool names', () => {
    expect(toolName('crm.upsert_company')).toBe('crm__upsert_company');
  });
});
