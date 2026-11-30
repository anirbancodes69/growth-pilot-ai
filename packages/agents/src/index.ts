import type { AgentDefinition } from '@growthpilot/agent-sdk';
import { InternalError } from '@growthpilot/shared';

import { createEngagementAgent, type ThreadReader } from './engagement/index.js';
import { systemDiagnosticAgent } from './system-diagnostic/index.js';

export {
  CONTEXT_CHARACTERS,
  createEngagementAgent,
  createThreadTool,
  type EngagementInput,
  type EngagementOutput,
  type ThreadReader,
} from './engagement/index.js';

export { SUBSCRIPTIONS } from './subscriptions.js';

export {
  echoTool,
  flakyTool,
  simulatePaymentTool,
  systemDiagnosticAgent,
  type DiagnosticInput,
  type DiagnosticOutput,
} from './system-diagnostic/index.js';

/** The domain services agent tools are built with (ADR-0022). */
export interface AgentDependencies {
  readonly threads: ThreadReader;
}

/**
 * Every production agent this build can run (docs/agents/). Not to be confused
 * with Claude Code subagents.
 */
export function createAgents({ threads }: AgentDependencies): readonly AgentDefinition[] {
  return [systemDiagnosticAgent, createEngagementAgent(threads)];
}

const unavailable = () =>
  Promise.reject(new InternalError('This process registers agents but does not run their tools'));

/**
 * The same agents for processes that only register and schedule them. Their
 * definitions, and so their versions, do not depend on the services.
 */
export const AGENTS = createAgents({ threads: { read: unavailable } });
