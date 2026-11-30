import {
  createAnthropicProvider,
  createSimulatedProvider,
  type AgentDefinition,
  type LlmProvider,
  type ModelTier,
  type SimulationContext,
} from '@growthpilot/agent-sdk';

export interface ModelChoice {
  readonly llm: LlmProvider;
  readonly model: string;
}

/** Picks the provider and model for one execution. */
export type ModelResolver = (agent: AgentDefinition, context: SimulationContext) => ModelChoice;

export const simulatedModels: ModelResolver = (agent, context) => ({
  llm: createSimulatedProvider(agent, context),
  model: 'simulated',
});

/** Without a model only agents that script their own behaviour can run. */
export const canSimulate = (agent: AgentDefinition): boolean => agent.simulate !== undefined;

export function anthropicModels(
  apiKey: string,
  models: Readonly<Record<ModelTier, string>>,
): ModelResolver {
  // One client for the process; it holds the connection pool.
  const llm = createAnthropicProvider({ apiKey });
  return (agent) => ({ llm, model: models[agent.model.tier] });
}
