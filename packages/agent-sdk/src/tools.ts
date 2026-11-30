import type { ActionClass } from '@growthpilot/contracts';
import type { Logger } from '@growthpilot/shared';
import type { z } from 'zod';

import type { EntityRef } from './events.js';

/** What a tool may know about the call. Identity comes from the task, never from the model. */
export interface ToolContext {
  readonly tenantId: string;
  readonly taskId: string;
  readonly executionId: string;
  readonly workflowRunId: string | null;
  readonly agentKey: string;
  /**
   * The task's validated input. A tool that must stay within the records its task
   * is about takes them from here, never from the model.
   */
  readonly taskInput?: unknown;
  /** Pass to providers that support idempotent requests. Stable across resumption. */
  readonly idempotencyKey: string;
  /** Aborts on cancellation or when the tool's time limit passes. */
  readonly signal: AbortSignal;
  readonly logger: Logger;
  /** Creates a follow-up task. Present only where the control plane provides it. */
  readonly requestTask?: (request: {
    readonly agentKey: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly entity?: EntityRef;
  }) => Promise<{ taskId: string }>;
}

/**
 * A capability an agent may request. Tools run only through the Tool Gateway,
 * after the policy engine has allowed the call (ADR-0008).
 */
export interface Tool<TInput = unknown, TOutput = unknown> {
  /** `domain.verb_object`, for example `crm.upsert_company`. */
  readonly key: string;
  readonly description: string;
  readonly input: z.ZodType<TInput>;
  readonly output: z.ZodType<TOutput>;
  readonly actionClass: ActionClass;
  /**
   * True when repeating a call with the same idempotency key cannot repeat its
   * effect. Reading is always repeatable.
   */
  readonly idempotent: boolean;
  readonly timeoutMs: number;
  execute(input: TInput, context: ToolContext): Promise<TOutput>;
}

const TOOL_KEY = /^[a-z][a-z0-9]*(_[a-z0-9]+)*\.[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const READ_ONLY: readonly ActionClass[] = ['INTERNAL_READ', 'EXTERNAL_READ'];

export const isReadOnly = (actionClass: ActionClass): boolean => READ_ONLY.includes(actionClass);

/** Model tool names may not contain dots: `crm.upsert_company` ↔ `crm__upsert_company`. */
export const toolName = (key: string): string => key.replace('.', '__');

export function defineTool<TInput, TOutput>(
  tool: Omit<Tool<TInput, TOutput>, 'idempotent' | 'timeoutMs'> & {
    readonly idempotent?: boolean;
    readonly timeoutMs?: number;
  },
): Tool<TInput, TOutput> {
  if (!TOOL_KEY.test(tool.key) || toolName(tool.key).length > 64) {
    throw new TypeError(`Invalid tool key: ${tool.key}`);
  }
  const timeoutMs = tool.timeoutMs ?? 30_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError(`Invalid timeout for tool ${tool.key}`);
  }
  return Object.freeze({
    ...tool,
    timeoutMs,
    idempotent: isReadOnly(tool.actionClass) || (tool.idempotent ?? false),
  });
}
