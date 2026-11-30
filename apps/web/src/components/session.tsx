'use client';

import {
  createTenantResponseSchema,
  roleHasPermission,
  sessionResponseSchema,
  type Permission,
  type SessionResponse,
} from '@growthpilot/contracts';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
  type SubmitEvent,
} from 'react';
import type { z } from 'zod';

import { ApiError, apiCommand, apiRequest, type RequestOptions } from '../lib/client/api';
import { useAction, useResource } from './use-resource';
import { Button, ErrorNote, Field, inputClass, Loading } from './ui';

type Membership = SessionResponse['memberships'][number];

interface Session {
  readonly tenant: Membership;
  /** What the role may do. The API enforces it; this only hides what would be refused. */
  readonly can: (permission: Permission) => boolean;
  /** A request in the selected tenant. */
  readonly request: <TSchema extends z.ZodType>(
    path: string,
    schema: TSchema,
    options?: RequestOptions,
  ) => Promise<z.output<TSchema>>;
}

const SessionContext = createContext<Session | undefined>(undefined);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession needs the console layout');
  return session;
}

const NAVIGATION = [
  ['/runs', 'Runs'],
  ['/conversations', 'Conversations'],
  ['/approvals', 'Approvals'],
  ['/dead-letters', 'Dead letters'],
  ['/agents', 'Agents'],
  ['/monitoring', 'Monitoring'],
] as const;

function CreateTenant({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState('');
  const action = useAction();
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    void action.run(async () => {
      await apiRequest('/tenants', createTenantResponseSchema, { method: 'POST', body: { name } });
      onCreated();
    });
  };
  return (
    <main className="mx-auto flex max-w-sm flex-col gap-4 px-6 py-24">
      <h1 className="text-2xl font-semibold tracking-tight">Create your workspace</h1>
      <p className="text-sm text-slate-600">
        A workspace (tenant) holds your agents, runs and approvals. You will be its owner.
      </p>
      <form method="post" onSubmit={submit} className="flex flex-col gap-3">
        <Field
          label="Workspace name"
          required
          minLength={2}
          maxLength={100}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <ErrorNote error={action.error} />
        <Button type="submit" disabled={action.busy}>
          Create workspace
        </Button>
      </form>
    </main>
  );
}

export function ConsoleShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [selected, setSelected] = useState<string>();
  const signOutAction = useAction();
  const me = useResource('me', () => apiRequest('/auth/me', sessionResponseSchema));

  const toSignIn = useCallback(() => {
    router.replace('/login');
  }, [router]);
  const expired = me.error instanceof ApiError && me.error.status === 401;
  useEffect(() => {
    if (expired) toSignIn();
  }, [expired, toSignIn]);

  const memberships = me.data?.memberships;
  const tenant =
    memberships?.find((item) => item.tenantId === selected) ??
    memberships?.find((item) => item.tenantId === me.data?.activeTenantId) ??
    memberships?.[0];

  const session = useMemo<Session | undefined>(
    () =>
      tenant && {
        tenant,
        can: (permission) => roleHasPermission(tenant.role, permission),
        request: async (path, schema, options = {}) => {
          try {
            return await apiRequest(path, schema, { ...options, tenantId: tenant.tenantId });
          } catch (error) {
            if (error instanceof ApiError && error.status === 401) toSignIn();
            throw error;
          }
        },
      },
    [tenant, toSignIn],
  );

  if (expired) return <p className="p-8 text-sm text-slate-500">Taking you to sign-in…</p>;
  if (!me.data) {
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-3 p-8">
        {me.error ? <ErrorNote error={me.error} /> : <Loading />}
        {me.error ? <Button onClick={me.reload}>Try again</Button> : null}
      </div>
    );
  }
  if (!session) return <CreateTenant onCreated={me.reload} />;

  const signOut = () =>
    void signOutAction.run(async () => {
      await apiCommand('/auth/logout', { method: 'POST' });
      toSignIn();
    });

  return (
    <SessionContext value={session}>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <span className="font-semibold">GrowthPilot AI</span>
          <nav aria-label="Console" className="flex flex-wrap gap-4 text-sm">
            {NAVIGATION.map(([href, label]) => (
              <Link
                key={href}
                href={href}
                {...(pathname.startsWith(href) ? { 'aria-current': 'page' } : {})}
                className="text-slate-600 hover:text-slate-900 aria-[current=page]:font-semibold aria-[current=page]:text-slate-900"
              >
                {label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex flex-wrap items-center gap-3 text-sm">
            {me.data.memberships.length > 1 ? (
              <select
                aria-label="Workspace"
                className={inputClass}
                value={session.tenant.tenantId}
                onChange={(event) => {
                  setSelected(event.target.value);
                  // The page in view may belong to the other workspace.
                  router.push('/runs');
                }}
              >
                {me.data.memberships.map((item) => (
                  <option key={item.tenantId} value={item.tenantId}>
                    {item.tenantName}
                  </option>
                ))}
              </select>
            ) : (
              <span className="font-medium">{session.tenant.tenantName}</span>
            )}
            <span className="text-slate-500">
              {me.data.user.email} · {session.tenant.role}
            </span>
            <Button variant="secondary" onClick={signOut} disabled={signOutAction.busy}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
      {/* Remounted on a change of workspace, so nothing of the previous one remains. */}
      <main
        key={session.tenant.tenantId}
        className="mx-auto flex max-w-6xl flex-col gap-4 px-6 py-6"
      >
        <ErrorNote error={signOutAction.error} />
        {children}
      </main>
    </SessionContext>
  );
}
