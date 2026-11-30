'use client';

import {
  approvalListResponseSchema,
  approvalResponseSchema,
  type ApprovalResponse,
} from '@growthpilot/contracts';
import Link from 'next/link';
import { useState } from 'react';

import { usePager } from '../../../components/pager';
import { useSession } from '../../../components/session';
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorNote,
  Facts,
  Field,
  JsonBlock,
  Loading,
  PageHeader,
} from '../../../components/ui';
import { useAction, useResource } from '../../../components/use-resource';
import { formatMicros, formatTime, shortId } from '../../../lib/client/format';

function ApprovalItem({
  approval,
  onChange,
}: {
  approval: ApprovalResponse;
  onChange: () => void;
}) {
  const { request } = useSession();
  const [reason, setReason] = useState('');
  const action = useAction();
  const decide = (decision: 'approve' | 'reject') =>
    void action.run(async () => {
      try {
        await request(`/approvals/${approval.id}/${decision}`, approvalResponseSchema, {
          method: 'POST',
          body: { reason },
        });
      } finally {
        // Someone else may have decided first; show how it stands now.
        onChange();
      }
    });
  return (
    <Card title={`${approval.action.tool} requested by ${approval.agentKey}`}>
      <Facts
        items={[
          ['Status', <Badge key="status" status={approval.status} />],
          ['Action class', approval.actionClass],
          ['Why a person must decide', approval.reasonCode],
          [
            'Task',
            <Link key="task" href={`/tasks/${approval.taskId}`} className="font-mono underline">
              {shortId(approval.taskId)}
            </Link>,
          ],
          ['Agent version', approval.agentVersion ?? '—'],
          ['Task cost so far', formatMicros(approval.taskCostMicros)],
          ['Requested', formatTime(approval.requestedAt)],
          ['Expires', formatTime(approval.expiresAt)],
        ]}
      />
      <JsonBlock label="Exactly what will happen if approved" value={approval.action.input} />
      {approval.status === 'PENDING' ? (
        approval.canResolve ? (
          <div className="flex flex-col gap-2">
            <Field
              label="Reason for your decision"
              maxLength={1_000}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
            <div className="flex gap-2">
              <Button
                disabled={action.busy || reason.trim() === ''}
                onClick={() => {
                  decide('approve');
                }}
              >
                Approve
              </Button>
              <Button
                variant="danger"
                disabled={action.busy || reason.trim() === ''}
                onClick={() => {
                  decide('reject');
                }}
              >
                Reject
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-600">Your role cannot decide this approval.</p>
        )
      ) : (
        <p className="text-sm text-slate-600">
          {approval.resolvedAt ? `Resolved ${formatTime(approval.resolvedAt)}. ` : ''}
          {approval.decisionReason ?? ''}
        </p>
      )}
      <ErrorNote error={action.error} />
    </Card>
  );
}

export default function ApprovalsPage() {
  const { request } = useSession();
  const [pendingOnly, setPendingOnly] = useState(true);
  const pager = usePager();
  const path = `/approvals${pager.query(pendingOnly ? { status: 'PENDING' } : {})}`;
  const approvals = useResource(
    path,
    () => request(path, approvalListResponseSchema),
    () => 3_000,
  );

  return (
    <>
      <PageHeader title="Approvals">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={pendingOnly}
            onChange={(event) => {
              setPendingOnly(event.target.checked);
            }}
          />
          Waiting only
        </label>
      </PageHeader>
      <ErrorNote error={approvals.error} />
      {!approvals.data ? (
        approvals.error ? null : (
          <Loading />
        )
      ) : approvals.data.data.length === 0 ? (
        <Empty>{pendingOnly ? 'Nothing is waiting for a decision.' : 'No approvals yet.'}</Empty>
      ) : (
        approvals.data.data.map((approval) => (
          <ApprovalItem key={approval.id} approval={approval} onChange={approvals.reload} />
        ))
      )}
      {pager.controls(approvals.data?.nextCursor)}
    </>
  );
}
