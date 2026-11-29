import { agentKeySchema, ENTITY_TYPES, uuidSchema } from '@growthpilot/contracts';
import { InternalError, ValidationError } from '@growthpilot/shared';
import { z } from 'zod';

import { defineTool } from './tools.js';

export const REQUEST_TASK_TOOL_KEY = 'tasks.request';

export const requestTaskInputSchema = z.strictObject({
  agentKey: agentKeySchema.describe('The agent that should do the work'),
  inputJson: z.string().max(20_000).describe('The task input as a JSON object, encoded as text'),
  entity: z
    .strictObject({ type: z.enum(ENTITY_TYPES), id: uuidSchema })
    .optional()
    .describe('What the work is about, when it concerns one record'),
});

export type RequestTaskInput = z.output<typeof requestTaskInputSchema>;

/**
 * The only way an agent asks another agent for work. The Tool Gateway checks the
 * request against the agent's `mayRequest` list and the loop guards before it runs
 * (docs/ORCHESTRATION.md §5).
 */
export const requestTaskTool = defineTool({
  key: REQUEST_TASK_TOOL_KEY,
  description: 'Asks an agent to do follow-up work as a new task.',
  input: requestTaskInputSchema,
  output: z.object({ taskId: uuidSchema }),
  actionClass: 'INTERNAL_WRITE',
  // The new task is keyed by the call, so repeating the call creates nothing new.
  idempotent: true,
  async execute(input, context) {
    if (!context.requestTask) {
      throw new InternalError('Task requests are not available here');
    }
    let taskInput: unknown;
    try {
      taskInput = JSON.parse(input.inputJson);
    } catch {
      throw new ValidationError('inputJson is not valid JSON');
    }
    const parsed = z.record(z.string(), z.unknown()).safeParse(taskInput);
    if (!parsed.success) throw new ValidationError('inputJson must encode an object');
    return context.requestTask({
      agentKey: input.agentKey,
      input: parsed.data,
      ...(input.entity ? { entity: input.entity } : {}),
    });
  },
});
