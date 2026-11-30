import type { AgentDefinition } from '@growthpilot/agent-sdk';

import { systemDiagnosticAgent } from './system-diagnostic/index.js';

export { SUBSCRIPTIONS } from './subscriptions.js';

export {
  echoTool,
  flakyTool,
  simulatePaymentTool,
  systemDiagnosticAgent,
  type DiagnosticInput,
  type DiagnosticOutput,
} from './system-diagnostic/index.js';

/**
 * Every production agent this build can run. Business agents are added from
 * Phase 2 (docs/agents/). Not to be confused with Claude Code subagents.
 */
export const AGENTS: readonly AgentDefinition[] = [systemDiagnosticAgent];
