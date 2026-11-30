'use client';

import { workflowRunListResponseSchema } from '@growthpilot/contracts';
import Link from 'next/link';

import { usePager } from '../../../components/pager';
import { useSession } from '../../../components/session';
import { StartDiagnosticRun } from '../../../components/start-run';
import { Badge, Card, Empty, ErrorNote, Loading, PageHeader, Table } from '../../../components/ui';
import { useResource } from '../../../components/use-resource';
import { formatMicros, formatTime, shortId } from '../../../lib/client/format';

export default function RunsPage() {
  const { request, can } = useSession();
  const pager = usePager();
  const path = `/workflow-runs${pager.query()}`;
  const runs = useResource(
    path,
    () => request(path, workflowRunListResponseSchema),
    () => 3_000,
  );

  return (
    <>
      <PageHeader title="Workflow runs" />
      {can('run:manage') ? <StartDiagnosticRun /> : null}
      <ErrorNote error={runs.error} />
      <Card>
        {!runs.data ? (
          runs.error ? null : (
            <Loading />
          )
        ) : runs.data.data.length === 0 ? (
          <Empty>No runs yet.</Empty>
        ) : (
          <Table
            label="Workflow runs"
            columns={['Run', 'Kind', 'Status', 'Spent', 'Budget', 'Started']}
          >
            {runs.data.data.map((run) => (
              <tr key={run.id}>
                <td>
                  <Link href={`/runs/${run.id}`} className="font-mono underline">
                    {shortId(run.id)}
                  </Link>
                </td>
                <td>{run.kind}</td>
                <td>
                  <Badge status={run.status} />
                </td>
                <td>{formatMicros(run.spentMicros)}</td>
                <td>{formatMicros(run.budgetMicros)}</td>
                <td>{formatTime(run.createdAt)}</td>
              </tr>
            ))}
          </Table>
        )}
        {pager.controls(runs.data?.nextCursor)}
      </Card>
    </>
  );
}
