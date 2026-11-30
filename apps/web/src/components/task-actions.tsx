'use client';

import { taskDetailResponseSchema, type TaskResponse } from '@growthpilot/contracts';

import { useSession } from './session';
import { useAction } from './use-resource';
import { Button, ErrorNote } from './ui';

const CANCELLABLE = new Set([
  'PENDING',
  'QUEUED',
  'RUNNING',
  'RETRY_SCHEDULED',
  'WAITING_APPROVAL',
  'DEAD_LETTERED',
]);
const RETRYABLE = new Set(['FAILED', 'DEAD_LETTERED']);

/** Retry and cancel, offered for the states that allow them. */
export function TaskActions({
  task,
  onChange,
}: {
  task: Pick<TaskResponse, 'id' | 'status'>;
  onChange: () => void;
}) {
  const { request, can } = useSession();
  const action = useAction();
  if (!can('run:manage')) return null;
  const send = (what: 'retry' | 'cancel') =>
    void action.run(async () => {
      await request(`/tasks/${task.id}/${what}`, taskDetailResponseSchema, { method: 'POST' });
      onChange();
    });
  return (
    <div className="flex flex-col items-start gap-2">
      <div className="flex gap-2">
        {RETRYABLE.has(task.status) ? (
          <Button
            disabled={action.busy}
            onClick={() => {
              send('retry');
            }}
          >
            Retry
          </Button>
        ) : null}
        {CANCELLABLE.has(task.status) ? (
          <Button
            variant="danger"
            disabled={action.busy}
            onClick={() => {
              send('cancel');
            }}
          >
            Cancel task
          </Button>
        ) : null}
      </div>
      <ErrorNote error={action.error} />
    </div>
  );
}
