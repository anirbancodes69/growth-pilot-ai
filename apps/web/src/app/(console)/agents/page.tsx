'use client';

import {
  agentListResponseSchema,
  agentResponseSchema,
  agentVersionListResponseSchema,
  type AgentResponse,
  type UpdateAgentConfigRequest,
} from '@growthpilot/contracts';
import { useState, type SubmitEvent } from 'react';

import { useSession } from '../../../components/session';
import {
  Badge,
  Button,
  Card,
  ErrorNote,
  Facts,
  Field,
  inputClass,
  Loading,
  PageHeader,
} from '../../../components/ui';
import { useAction, useResource } from '../../../components/use-resource';
import { ApiError } from '../../../lib/client/api';
import { formatMicros, formatTime, parseDollars } from '../../../lib/client/format';

/** Micro-dollars as the plain number a person would type. */
const asDollars = (micros: string | null) =>
  micros === null ? '' : formatMicros(micros).replace(/[$,]/g, '');

function AgentSettings({ agent, onChange }: { agent: AgentResponse; onChange: () => void }) {
  const { request, can } = useSession();
  const action = useAction();
  const [enabled, setEnabled] = useState(agent.config.enabled);
  const [budget, setBudget] = useState(asDollars(agent.config.dailyBudgetMicros));
  const [disabled, setDisabled] = useState<readonly string[]>(agent.config.disabledTools);
  const [pinned, setPinned] = useState(agent.config.pinnedVersion ?? '');
  const [saved, setSaved] = useState(false);
  const base = `/agents/${agent.key}`;
  const versions = useResource(`${base}/versions`, () =>
    request(`${base}/versions`, agentVersionListResponseSchema),
  );
  const editable = can('agent:configure');

  const patch = async (body: UpdateAgentConfigRequest) => {
    setSaved(false);
    await request(`${base}/config`, agentResponseSchema, { method: 'PATCH', body });
    onChange();
  };

  const save = (event: SubmitEvent) => {
    event.preventDefault();
    void action.run(async () => {
      const dailyBudgetMicros = budget.trim() === '' ? null : parseDollars(budget);
      if (dailyBudgetMicros === undefined) {
        throw new ApiError(0, 'VALIDATION_ERROR', 'Enter the budget as a dollar amount, like 1.50');
      }
      await patch({
        enabled,
        dailyBudgetMicros,
        disabledTools: [...disabled],
        pinnedVersion: pinned === '' ? null : pinned,
      });
      setSaved(true);
    });
  };

  return (
    <Card title={agent.name}>
      <p className="text-sm text-slate-600">{agent.description}</p>
      <Facts
        items={[
          ['Key', agent.key],
          ['Current version', agent.currentVersion],
          [
            'State',
            <Badge
              key="state"
              status={
                !agent.config.enabled ? 'DISABLED' : agent.config.pausedAt ? 'PAUSED' : 'ENABLED'
              }
            />,
          ],
          ['Capabilities', agent.capabilities.join(', ') || '—'],
        ]}
      />
      {agent.config.pausedAt ? (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
          <span>
            Paused {formatTime(agent.config.pausedAt)}: {agent.config.pausedReason ?? 'no reason'}.
            Its tasks wait.
          </span>
          {editable ? (
            <Button
              disabled={action.busy}
              onClick={() => void action.run(() => patch({ paused: false }))}
            >
              Resume
            </Button>
          ) : null}
        </div>
      ) : null}
      <form method="post" onSubmit={save} className="flex flex-col gap-3">
        <fieldset disabled={!editable || action.busy} className="flex flex-col gap-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => {
                setEnabled(event.target.checked);
              }}
            />
            Enabled for this workspace
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Daily budget (USD)"
              hint="Empty means no daily limit."
              inputMode="decimal"
              value={budget}
              onChange={(event) => {
                setBudget(event.target.value);
              }}
            />
            <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
              Version
              <select
                className={inputClass}
                value={pinned}
                onChange={(event) => {
                  setPinned(event.target.value);
                }}
              >
                <option value="">Newest</option>
                {versions.data?.data.map((version) => (
                  <option key={version.version} value={version.version}>
                    {version.version}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-medium text-slate-700">Tools</legend>
            {agent.tools.map((tool) => (
              <label key={tool.key} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={!disabled.includes(tool.key)}
                  onChange={(event) => {
                    setDisabled(
                      event.target.checked
                        ? disabled.filter((key) => key !== tool.key)
                        : [...disabled, tool.key],
                    );
                  }}
                />
                <span className="font-mono">{tool.key}</span>
                <span className="text-slate-500">{tool.actionClass}</span>
              </label>
            ))}
          </fieldset>
        </fieldset>
        <ErrorNote error={action.error} />
        {editable ? (
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={action.busy}>
              Save settings
            </Button>
            {saved ? (
              <p role="status" className="text-sm text-emerald-800">
                Saved.
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-slate-600">Only owners and administrators change settings.</p>
        )}
      </form>
    </Card>
  );
}

export default function AgentsPage() {
  const { request } = useSession();
  const agents = useResource('/agents', () => request('/agents', agentListResponseSchema));
  return (
    <>
      <PageHeader title="Agents" />
      <ErrorNote error={agents.error} />
      {!agents.data
        ? !agents.error && <Loading />
        : agents.data.data.map((agent) => (
            <AgentSettings key={agent.key} agent={agent} onChange={agents.reload} />
          ))}
    </>
  );
}
