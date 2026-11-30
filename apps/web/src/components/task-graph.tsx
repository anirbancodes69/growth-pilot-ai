import Link from 'next/link';

import { shortId } from '../lib/client/format';
import type { TaskNode } from '../lib/client/task-tree';
import { Badge } from './ui';

/** The tasks of a run, each under the task that asked for it. */
export function TaskGraph({ nodes, label }: { nodes: readonly TaskNode[]; label?: string }) {
  return (
    <ul
      {...(label ? { 'aria-label': label } : {})}
      className="flex flex-col gap-2 [&_ul]:mt-2 [&_ul]:ml-3 [&_ul]:border-l [&_ul]:border-slate-300 [&_ul]:pl-4"
    >
      {nodes.map(({ task, children }) => (
        <li key={task.id} data-depth={task.depth}>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Link href={`/tasks/${task.id}`} className="font-mono underline">
              {shortId(task.id)}
            </Link>
            <span className="font-medium">{task.agentKey}</span>
            <Badge status={task.status} />
            <span className="text-slate-500">
              attempt {task.attemptCount} of {task.maxAttempts}
            </span>
            {task.lastError ? <span className="text-red-800">{task.lastError.message}</span> : null}
          </div>
          {children.length > 0 ? <TaskGraph nodes={children} /> : null}
        </li>
      ))}
    </ul>
  );
}
