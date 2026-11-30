'use client';

import { workflowRunDetailResponseSchema } from '@growthpilot/contracts';
import { useRouter } from 'next/navigation';
import { useRef, useState, type SubmitEvent } from 'react';

import { ApiError, newIdempotencyKey } from '../lib/client/api';
import { parseDollars } from '../lib/client/format';
import { useSession } from './session';
import { useAction } from './use-resource';
import { Button, Card, ErrorNote, Field, inputClass } from './ui';

/**
 * Starts the diagnostic workflow, the only kind that exists before Phase 2. It
 * does no business work and contacts nobody.
 */
export function StartDiagnosticRun() {
  const { request } = useSession();
  const router = useRouter();
  const action = useAction();
  const [message, setMessage] = useState('Platform check');
  const [steps, setSteps] = useState(1);
  const [followUps, setFollowUps] = useState(0);
  const [toolFailures, setToolFailures] = useState(0);
  const [fail, setFail] = useState('none');
  const [approval, setApproval] = useState(false);
  const [budget, setBudget] = useState('1');
  /** One key per distinct request, so sending it again cannot start a second run. */
  const attempt = useRef<{ body: string; key: string }>(undefined);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    void action.run(async () => {
      const budgetMicros = parseDollars(budget);
      if (budgetMicros === undefined) {
        throw new ApiError(0, 'VALIDATION_ERROR', 'Enter the budget as a dollar amount, like 1.50');
      }
      const body = {
        kind: 'diagnostic_run',
        input: { message, steps, followUps, toolFailures, fail, requestApproval: approval },
        budgetMicros,
      };
      const serialised = JSON.stringify(body);
      if (attempt.current?.body !== serialised) {
        attempt.current = { body: serialised, key: newIdempotencyKey() };
      }
      const run = await request('/workflow-runs', workflowRunDetailResponseSchema, {
        method: 'POST',
        body,
        idempotencyKey: attempt.current.key,
      });
      attempt.current = undefined;
      router.push(`/runs/${run.id}`);
    });
  };

  const number = (
    label: string,
    value: number,
    set: (next: number) => void,
    max: number,
    min = 0,
  ) => (
    <Field
      label={label}
      type="number"
      min={min}
      max={max}
      required
      value={value}
      onChange={(event) => {
        set(Number(event.target.value));
      }}
    />
  );

  return (
    <Card title="Start a diagnostic run">
      <p className="text-sm text-slate-600">
        Checks that agents run, pause for approval, recover and report. It does no business work and
        contacts nobody.
      </p>
      <form method="post" onSubmit={submit} className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field
            label="Message"
            required
            maxLength={200}
            value={message}
            onChange={(event) => {
              setMessage(event.target.value);
            }}
          />
          {number('Echo steps', steps, setSteps, 5, 1)}
          {number('Follow-up tasks', followUps, setFollowUps, 3)}
          {number('Tool failures', toolFailures, setToolFailures, 3)}
          <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
            Simulated failure
            <select
              className={inputClass}
              value={fail}
              onChange={(event) => {
                setFail(event.target.value);
              }}
            >
              <option value="none">None</option>
              <option value="once">First attempt fails</option>
              <option value="always">Every attempt fails</option>
              <option value="refuse">The model refuses</option>
            </select>
          </label>
          <Field
            label="Budget (USD)"
            inputMode="decimal"
            required
            value={budget}
            onChange={(event) => {
              setBudget(event.target.value);
            }}
          />
          <label className="flex items-center gap-2 self-end py-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={approval}
              onChange={(event) => {
                setApproval(event.target.checked);
              }}
            />
            Ask for an approval
          </label>
        </div>
        <ErrorNote error={action.error} />
        <div>
          <Button type="submit" disabled={action.busy}>
            Start run
          </Button>
        </div>
      </form>
    </Card>
  );
}
