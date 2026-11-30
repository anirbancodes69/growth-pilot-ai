'use client';

import { workflowRunDetailResponseSchema } from '@growthpilot/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';

import { useSession } from '../../../../components/session';
import { TaskGraph } from '../../../../components/task-graph';
import {
  Badge,
  Button,
  Card,
  ErrorNote,
  Facts,
  JsonBlock,
  Loading,
  PageHeader,
} from '../../../../components/ui';
import { useAction, useResource } from '../../../../components/use-resource';
import { formatMicros, formatTime, shortId } from '../../../../lib/client/format';
import { taskTree } from '../../../../lib/client/task-tree';

const FINISHED = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED']);

export default function RunPage() {
  const { runId } = useParams<{ runId: string }>();
  const { request, can } = useSession();
  const path = `/workflow-runs/${encodeURIComponent(runId)}`;
  const run = useResource(
    path,
    () => request(path, workflowRunDetailResponseSchema),
    // A follow-up can reopen a finished run, so it is still checked now and then.
    (data) => (FINISHED.has(data.status) ? 5_000 : 1_500),
  );
  const cancel = useAction();

  if (!run.data) {
    return run.error ? <ErrorNote error={run.error} /> : <Loading />;
  }
  const data = run.data;
  return (
    <>
      <PageHeader title={`Run ${shortId(data.id)}`}>
        {can('run:manage') && !FINISHED.has(data.status) ? (
          <Button
            variant="danger"
            disabled={cancel.busy}
            onClick={() =>
              void cancel.run(async () => {
                await request(`${path}/cancel`, workflowRunDetailResponseSchema, {
                  method: 'POST',
                });
                run.reload();
              })
            }
          >
            Cancel run
          </Button>
        ) : null}
      </PageHeader>
      <ErrorNote error={run.error} />
      <ErrorNote error={cancel.error} />
      <Card>
        <Facts
          items={[
            ['Status', <Badge key="status" status={data.status} />],
            ['Kind', data.kind],
            ['Spent', `${formatMicros(data.spentMicros)} of ${formatMicros(data.budgetMicros)}`],
            ['Tasks', `${String(data.tasks.length)} of at most ${String(data.maxTasks)}`],
            ['Started', formatTime(data.createdAt)],
            ['Updated', formatTime(data.updatedAt)],
          ]}
        />
        <JsonBlock label="Input" value={data.input} />
      </Card>
      <Card title="Task graph">
        <TaskGraph label="Tasks of this run" nodes={taskTree(data.tasks)} />
        <p className="text-sm text-slate-500">
          Waiting for a decision? See{' '}
          <Link href="/approvals" className="underline">
            approvals
          </Link>
          .
        </p>
      </Card>
    </>
  );
}
