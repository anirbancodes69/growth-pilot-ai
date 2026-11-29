import type { AgentDefinition, SimulationContext } from '../agent.js';
import { ModelRequestError } from '../errors.js';
import { fakeTurn } from './fake.js';
import type { LlmProvider } from './types.js';

/**
 * Runs a system agent without any model, for local development and tests.
 * Agents without a simulation fail, so business results are never invented.
 */
export function createSimulatedProvider(
  agent: AgentDefinition,
  context: SimulationContext,
): LlmProvider {
  return {
    name: 'simulated',
    complete(request, signal) {
      if (signal.aborted) return Promise.reject(signal.reason as Error);
      if (!agent.simulate) {
        return Promise.reject(
          new ModelRequestError(`No model is configured and ${agent.key} cannot be simulated`),
        );
      }
      const reply = agent.simulate(request, context);
      return reply instanceof Error
        ? Promise.reject(reply)
        : Promise.resolve(fakeTurn(reply, request));
    },
  };
}
