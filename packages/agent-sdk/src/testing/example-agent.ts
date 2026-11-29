// Test support: a small business-like agent used by SDK tests.
import { z } from 'zod';

import { defineAgent, type AgentDefinition } from '../agent.js';
import { promptFromText } from '../prompt.js';
import { defineTool } from '../tools.js';

export const lookup = defineTool({
  key: 'crm.find_company',
  description: 'Finds a company by name.',
  input: z.strictObject({ name: z.string() }),
  output: z.object({ id: z.string() }),
  actionClass: 'INTERNAL_READ',
  execute: (input) => Promise.resolve({ id: `id-of-${input.name}` }),
});

export const save = defineTool({
  key: 'crm.save_note',
  description: 'Saves a note.',
  input: z.strictObject({ note: z.string() }),
  output: z.object({ saved: z.boolean() }),
  actionClass: 'INTERNAL_WRITE',
  execute: () => Promise.resolve({ saved: true }),
});

interface Input {
  company: string;
}
interface Output {
  companyId: string;
  score: number;
}

export const exampleAgent: AgentDefinition<Input, Output> = defineAgent<Input, Output>({
  key: 'example',
  type: 'business',
  version: '1.0.0',
  name: 'Example',
  description: 'An agent for tests.',
  objectives: ['Find the company'],
  instructions: promptFromText('You find companies.'),
  capabilities: ['testing'],
  input: z.strictObject({ company: z.string() }),
  output: z.object({ companyId: z.string(), score: z.number().int().min(0).max(100) }),
  tools: [save, lookup],
  memory: { read: ['task'], write: [] },
  emits: [],
  mayRequest: [],
  model: { tier: 'standard', effort: 'medium', maxTokensPerTurn: 4_000 },
  limits: { maxTurns: 6, maxToolCalls: 5, timeoutMs: 60_000, maxCostMicros: 1_000_000 },
  retry: { maxAttempts: 3, baseDelayMs: 100 },
  concurrency: { perTenant: 2, global: 4 },
});
