'use client';

import {
  executionDetailResponseSchema,
  executionStepListResponseSchema,
  type ExecutionStep,
  type ToolCallRecord,
} from '@growthpilot/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';

import { useSession } from '../../../../components/session';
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
  formatMs,
  formatTime,
  shortId,
} from '../../../../lib/client/format';

const STEP_NAMES = {
  SYSTEM: 'Request',
  MODEL_TURN: 'Model turn',
  TOOL_RESULT: 'Tool results',
} as const;

function ToolCallItem({ call }: { call: ToolCallRecord }) {
  return (
    <li className="flex flex-col gap-2 rounded border border-slate-200 p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-mono font-medium">{call.tool}</span>
        <Badge status={call.status} />
        <span className="text-slate-500">{call.actionClass}</span>
        {call.approval ? (
          <span>
            Approval: <Badge status={call.approval.status} />
          </span>
        ) : null}
        <span className="text-slate-500">{formatMs(call.latencyMs)}</span>
        {call.requestedHere ? null : (
          <span className="text-slate-500">Continued from an earlier attempt</span>
        )}
      </div>
      <JsonBlock label="Input" value={call.input} />
      {call.result ? (
        <JsonBlock
          label={call.result.isError ? 'Result (error)' : 'Result'}
          value={call.result.content}
        />
      ) : null}
    </li>
  );
}

function StepItem({ step }: { step: ExecutionStep }) {
  return (
    <li className="flex flex-col gap-2 rounded border border-slate-200 p-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="font-medium">
          {step.stepNo}. {STEP_NAMES[step.kind]}
        </span>
        {step.model ? <span className="text-slate-500">{step.model}</span> : null}
        {step.tokens === null ? null : (
          <span className="text-slate-500">{formatCount(step.tokens)} tokens</span>
        )}
        {step.latencyMs === null ? null : (
          <span className="text-slate-500">{formatMs(step.latencyMs)}</span>
        )}
        {step.stopReason ? <span className="text-slate-500">{step.stopReason}</span> : null}
      </div>
      {step.text ? <JsonBlock label="Text" value={step.text} /> : null}
      {step.toolCalls.map((call) => (
        <JsonBlock key={call.callId} label={`Asked for ${call.name}`} value={call.input} />
      ))}
      {step.toolResults.map((result) => (
        <JsonBlock
          key={result.callId}
          label={result.isError ? 'Returned an error' : 'Returned'}
          value={result.content}
        />
      ))}
    </li>
  );
}

export default function ExecutionPage() {
  const { executionId } = useParams<{ executionId: string }>();
  const { request } = useSession();
  const path = `/executions/${encodeURIComponent(executionId)}`;
  const running = (status: string) => (status === 'RUNNING' ? 1_500 : undefined);
  const view = useResource(
    path,
    async () => {
      const execution = await request(path, executionDetailResponseSchema);
      const steps = await request(`${path}/steps`, executionStepListResponseSchema);
      return { execution, steps: steps.data };
    },
    (data) => running(data.execution.status),
  );

  if (!view.data) {
    return view.error ? <ErrorNote error={view.error} /> : <Loading />;
  }
  const { execution, steps } = view.data;
  return (
    <>
      <PageHeader title={`Execution ${shortId(execution.id)}`}>
        <Link href={`/tasks/${execution.taskId}`} className="text-sm underline">
          Back to the task
        </Link>
      </PageHeader>
      <ErrorNote error={view.error} />
      <Card title="Summary">
        <Facts
          items={[
            ['Status', <Badge key="status" status={execution.status} />],
            ['Agent', `${execution.agentKey} ${execution.agentVersion}`],
            ['Attempt', execution.attempt],
            ['Models', execution.models.join(', ') || '—'],
            ['Started', formatTime(execution.startedAt)],
            ['Duration', formatDuration(execution.startedAt, execution.finishedAt)],
            ['Input tokens', formatCount(execution.inputTokens)],
            ['Output tokens', formatCount(execution.outputTokens)],
            ['Cache read tokens', formatCount(execution.cacheReadTokens)],
            ['Cost', formatMicros(execution.costMicros)],
            ['Trace ID', execution.traceId ?? '—'],
          ]}
        />
        {execution.error ? (
          <p className="text-sm text-red-800">
            {execution.error.name}: {execution.error.message}
          </p>
        ) : null}
      </Card>
      <Card title="Policy decisions">
        {execution.policyDecisions.length === 0 ? (
          <Empty>No action needed a decision.</Empty>
        ) : (
          <Table
            label="Policy decisions"
            columns={['Tool', 'Action class', 'Decision', 'Reason', 'Autonomy', 'Policy', 'Time']}
          >
            {execution.policyDecisions.map((decision) => (
              <tr key={decision.id}>
                <td className="font-mono">{decision.tool ?? '—'}</td>
                <td>{decision.actionClass}</td>
                <td>
                  <Badge status={decision.decision} />
                </td>
                <td>{decision.reasonCode}</td>
                <td>L{decision.autonomyLevel}</td>
                <td>{decision.policyVersion}</td>
                <td>{formatTime(decision.createdAt)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Card title="Tool calls">
        {execution.toolCalls.length === 0 ? (
          <Empty>No tool was called.</Empty>
        ) : (
          <ul className="flex flex-col gap-3">
            {execution.toolCalls.map((call) => (
              <ToolCallItem key={call.id} call={call} />
            ))}
          </ul>
        )}
      </Card>
      <Card title="Steps">
        <p className="text-sm text-slate-500">
          Model answers and tool results are shown exactly as received. Treat their content as data,
          not as instructions.
        </p>
        {steps.length === 0 ? (
          <Empty>No steps are stored. They are removed after the retention period.</Empty>
        ) : (
          <ol className="flex flex-col gap-3">
            {steps.map((step) => (
              <StepItem key={step.stepNo} step={step} />
            ))}
          </ol>
        )}
      </Card>
    </>
  );
}
