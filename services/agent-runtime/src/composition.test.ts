import { AGENTS } from '@growthpilot/agents';
import { agentManifest } from '@growthpilot/agent-sdk';
import type { Database } from '@growthpilot/db';
import { describe, expect, it } from 'vitest';

import { composeAgents } from './composition.js';
import { canSimulate } from './models.js';

const composed = composeAgents({} as Database);

describe('the runtime’s agents', () => {
  // The API registers the same versions: a difference would stop one process.
  it('are the agents every other process registers', () => {
    const manifests = (agents: typeof AGENTS) =>
      agents.map((agent) => [agent.key, agent.version, agentManifest(agent)]);
    expect(manifests(composed.agents)).toEqual(manifests(AGENTS));
  });

  it('give every completion to an agent that exists', () => {
    const keys = composed.agents.map((agent) => agent.key);
    for (const completion of composed.completions) expect(keys).toContain(completion.agentKey);
  });

  it('run no business agent without a model', () => {
    expect(composed.agents.filter(canSimulate).map((agent) => agent.type)).toEqual(['system']);
  });
});
