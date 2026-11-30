'use client';

import { taskDetailResponseSchema } from '@growthpilot/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';

import { useSession } from '../../../../components/session';
import { TaskActions } from '../../../../components/task-actions';
import {
  Badge,
  Card,
  Empty,
  ErrorNote,
  Facts,
  JsonBlock,
  Loading,
  PageHeader,
  Table,
} from '../../../../components/ui';
import { useResource } from '../../../../components/use-resource';
import {
  formatCount,
  formatDuration,
  formatMicros,
  formatTime,
  shortId,
} from '../../../../lib/client/format';

const FINISHED = new Set(['SUCCEEDED', 'FAILED', 'DEAD_LETTERED', 'CANCELLED']);

export default function TaskPage() {
  const { taskId } = useParams<{ taskId: string }>();
  const { request } = useSession();
  const path = `/tasks/${encodeURIComponent(taskId)}`;
  const task = useResource(
    path,
    () => request(path, taskDetailResponseSchema),
    (data) => (FINISHED.has(data.status) ? 10_000 : 1_500),
  );

  if (!task.data) {
    return task.error ? <ErrorNote error={task.error} /> : <Loading />;
  }
  const data = task.data;
  const link = (href: string, id: string) => (
    <Link href={href} className="font-mono underline">
      {shortId(id)}
    </Link>
  );
  return (
    <>
      <PageHeader title={`Task ${shortId(data.id)}`}>
        <TaskActions task={data} onChange={task.reload} />
      </PageHeader>
      <ErrorNote error={task.error} />
      <Card>
        <Facts
          items={[
            ['Status', <Badge key="status" status={data.status} />],
            ['Agent', data.agentKey],
            ['Attempts', `${String(data.attemptCount)} of ${String(data.maxAttempts)}`],
            [
              'Run',
              data.workflowRunId ? link(`/runs/${data.workflowRunId}`, data.workflowRunId) : '—',
            ],
            [
              'Requested by task',
              data.parentTaskId ? link(`/tasks/${data.parentTaskId}`, data.parentTaskId) : '—',
            ],
            ['Created', formatTime(data.createdAt)],
            ['Updated', formatTime(data.updatedAt)],
            ['Cancellation', data.cancelRequested ? 'Requested' : '—'],
          ]}
        />
        {data.lastError ? (
          <p className="text-sm text-red-800">
            Last error: {data.lastError.name}: {data.lastError.message} (
            {data.lastError.retryable ? 'retryable' : 'not retryable'})
          </p>
        ) : null}
        <JsonBlock label="Input" value={data.input} />
        {data.output ? <JsonBlock label="Output" value={data.output} /> : null}
      </Card>
      <Card title="Executions">
        {data.executions.length === 0 ? (
          <Empty>Not started yet.</Empty>
        ) : (
          <Table
            label="Executions"
            columns={[
              'Attempt',
              'Status',
              'Started',
              'Duration',
              'Tokens in / out',
              'Cost',
              'Error',
            ]}
          >
            {data.executions.map((execution) => (
              <tr key={execution.id}>
                <td>
                  <Link href={`/executions/${execution.id}`} className="underline">
                    Attempt {execution.attempt}
                  </Link>
                </td>
                <td>
                  <Badge status={execution.status} />
                </td>
                <td>{formatTime(execution.startedAt)}</td>
                <td>{formatDuration(execution.startedAt, execution.finishedAt)}</td>
                <td>
                  {formatCount(execution.inputTokens)} / {formatCount(execution.outputTokens)}
                </td>
                <td>{execution.costMicros ? formatMicros(execution.costMicros) : '—'}</td>
                <td>{execution.error?.message ?? '—'}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
