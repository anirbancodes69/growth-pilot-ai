'use client';

import { agentHealthResponseSchema, queueHealthResponseSchema } from '@growthpilot/contracts';
import { useState } from 'react';

import { useSession } from '../../../components/session';
import {
  Badge,
  Card,
  Empty,
  ErrorNote,
  Facts,
  inputClass,
  Loading,
  PageHeader,
  Table,
} from '../../../components/ui';
import { useResource } from '../../../components/use-resource';
import {
  formatCount,
  formatMicros,
  formatMs,
  formatShare,
  formatTime,
} from '../../../lib/client/format';

const WINDOWS = [
  [60, 'Last hour'],
  [1_440, 'Last 24 hours'],
  [10_080, 'Last 7 days'],
] as const;

const seconds = (value: number | null) => formatMs(value === null ? null : value * 1_000);

export default function MonitoringPage() {
  const { request } = useSession();
  const [windowMinutes, setWindow] = useState(1_440);
  const path = `/monitoring/agents?windowMinutes=${String(windowMinutes)}`;
  const view = useResource(
    path,
    async () => ({
      health: await request(path, agentHealthResponseSchema),
      queues: await request('/monitoring/queues', queueHealthResponseSchema),
    }),
    () => 5_000,
  );
  const data = view.data;

  return (
    <>
      <PageHeader title="Agent health">
        <select
          aria-label="Period"
          className={inputClass}
          value={windowMinutes}
          onChange={(event) => {
            setWindow(Number(event.target.value));
          }}
        >
          {WINDOWS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </PageHeader>
      <ErrorNote error={view.error} />
      {!data ? (
        view.error ? null : (
          <Loading />
        )
      ) : (
        <>
          <Card title="Alerts">
            {data.health.alerts.length === 0 ? (
              <Empty>No alerts.</Empty>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {data.health.alerts.map((alert) => (
                  <li key={`${alert.rule} ${alert.agentKey ?? ''}`} className="text-red-800">
                    <span className="font-medium">{alert.rule.replaceAll('_', ' ')}</span>
                    {alert.agentKey ? ` (${alert.agentKey})` : ''}: {alert.message}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Executions">
            {data.health.agents.length === 0 ? (
              <Empty>No agent has run in this period.</Empty>
            ) : (
              <Table
                label="Executions by agent"
                columns={[
                  'Agent',
                  'Succeeded',
                  'Failed',
                  'Failure rate',
                  'p50',
                  'p95',
                  'Retries',
                  'Tokens in / out',
                  'Cost',
                  'Tasks by status',
                ]}
              >
                {data.health.agents.map((agent) => (
                  <tr key={agent.agentKey}>
                    <th scope="row" className="px-2 py-1.5 text-left font-medium">
                      {agent.agentKey} {agent.pausedAt ? <Badge status="PAUSED" /> : null}
                    </th>
                    <td>{formatCount(agent.executions.succeeded)}</td>
                    <td>{formatCount(agent.executions.failed)}</td>
                    <td>{formatShare(agent.executions.failureRate)}</td>
                    <td>{formatMs(agent.executions.p50Ms)}</td>
                    <td>{formatMs(agent.executions.p95Ms)}</td>
                    <td>{formatCount(agent.executions.retries)}</td>
                    <td>
                      {formatCount(agent.executions.inputTokens)} /{' '}
                      {formatCount(agent.executions.outputTokens)}
                    </td>
                    <td>{formatMicros(agent.executions.costMicros)}</td>
                    <td>
                      {agent.tasks.map((task) => (
                        <span key={task.status} className="mr-2 whitespace-nowrap">
                          <Badge status={task.status} /> {task.count}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
          <Card title="Waiting work">
            {data.queues.queues.length === 0 ? (
              <Empty>Nothing is queued, running or waiting.</Empty>
            ) : (
              <Table
                label="Queues"
                columns={[
                  'Agent',
                  'Queued',
                  'Running',
                  'Retry scheduled',
                  'Waiting approval',
                  'Dead-lettered',
                  'Oldest queued',
                ]}
              >
                {data.queues.queues.map((queue) => (
                  <tr key={queue.agentKey}>
                    <th scope="row" className="px-2 py-1.5 text-left font-medium">
                      {queue.agentKey}
                    </th>
                    <td>{queue.queued}</td>
                    <td>{queue.running}</td>
                    <td>{queue.retryScheduled}</td>
                    <td>{queue.waitingApproval}</td>
                    <td>{queue.deadLettered}</td>
                    <td>{seconds(queue.oldestQueuedSeconds)}</td>
                  </tr>
                ))}
              </Table>
            )}
            <Facts
              items={[
                ['Events not yet published', data.queues.events.unpublished],
                ['Oldest unpublished', seconds(data.queues.events.oldestUnpublishedSeconds)],
                ['Measured', formatTime(data.queues.generatedAt)],
              ]}
            />
          </Card>
        </>
      )}
    </>
  );
}
