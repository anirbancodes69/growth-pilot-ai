import type { TaskResponse } from '@growthpilot/contracts';

export interface TaskNode {
  readonly task: TaskResponse;
  readonly children: readonly TaskNode[];
}

/**
 * The task graph of a run. Tasks arrive in creation order; one whose parent is
 * not among them is shown as a root rather than hidden.
 */
export function taskTree(tasks: readonly TaskResponse[]): TaskNode[] {
  const nodes = new Map(
    tasks.map((task) => [task.id, { task, children: [] as TaskNode[] }] as const),
  );
  const roots: TaskNode[] = [];
  for (const node of nodes.values()) {
    const parentId = node.task.parentTaskId;
    const parent = parentId && parentId !== node.task.id ? nodes.get(parentId) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  return roots;
}
