'use client';

import { taskListResponseSchema } from '@growthpilot/contracts';
import Link from 'next/link';

import { usePager } from '../../../components/pager';
import { useSession } from '../../../components/session';
import { TaskActions } from '../../../components/task-actions';
import { Card, Empty, ErrorNote, Loading, PageHeader, Table } from '../../../components/ui';
import { useResource } from '../../../components/use-resource';
import { formatTime, shortId } from '../../../lib/client/format';

export default function DeadLettersPage() {
  const { request } = useSession();
  const pager = usePager();
  const path = `/tasks${pager.query({ status: 'DEAD_LETTERED' })}`;
  const tasks = useResource(
    path,
    () => request(path, taskListResponseSchema),
    () => 5_000,
  );

  return (
    <>
      <PageHeader title="Dead letters" />
      <p className="text-sm text-slate-600">
        Tasks that failed on every allowed attempt. Fix the cause, then retry or cancel them.
      </p>
      <ErrorNote error={tasks.error} />
      <Card>
        {!tasks.data ? (
          tasks.error ? null : (
            <Loading />
          )
        ) : tasks.data.data.length === 0 ? (
          <Empty>No dead-lettered tasks.</Empty>
        ) : (
          <Table
            label="Dead-lettered tasks"
            columns={['Task', 'Agent', 'Attempts', 'Last error', 'Since', 'Actions']}
          >
            {tasks.data.data.map((task) => (
              <tr key={task.id}>
                <td>
                  <Link href={`/tasks/${task.id}`} className="font-mono underline">
                    {shortId(task.id)}
                  </Link>
                </td>
                <td>{task.agentKey}</td>
                <td>
                  {task.attemptCount} of {task.maxAttempts}
                </td>
                <td>{task.lastError?.message ?? '—'}</td>
                <td>{formatTime(task.updatedAt)}</td>
                <td>
                  <TaskActions task={task} onChange={tasks.reload} />
                </td>
              </tr>
            ))}
          </Table>
        )}
        {pager.controls(tasks.data?.nextCursor)}
      </Card>
    </>
  );
}
