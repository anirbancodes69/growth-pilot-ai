import Link from 'next/link';
import { connection } from 'next/server';

import { getApiStatus } from '../lib/api-status';
import { webEnv } from '../lib/env';

const statusStyles = {
  ready: { label: 'API ready', dot: 'bg-emerald-500' },
  degraded: { label: 'API degraded', dot: 'bg-amber-500' },
  unreachable: { label: 'API unreachable', dot: 'bg-red-500' },
} as const;

export default async function HomePage() {
  // Rendered per request: the status must reflect the running API, not the build.
  await connection();
  const status = statusStyles[await getApiStatus(webEnv().API_BASE_URL)];

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-6 py-24">
      <h1 className="text-3xl font-semibold tracking-tight">GrowthPilot AI</h1>
      <p className="text-slate-600">
        Operator console: runs, approvals, agents and monitoring. Lead review arrives in a later
        release.
      </p>
      <p className="flex gap-4 text-sm font-medium">
        <Link href="/login" className="underline">
          Sign in
        </Link>
        <Link href="/runs" className="underline">
          Open the console
        </Link>
      </p>
      <p role="status" className="flex items-center gap-2 text-sm font-medium">
        <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${status.dot}`} />
        {status.label}
      </p>
    </main>
  );
}
