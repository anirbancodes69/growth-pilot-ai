'use client';

import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';

import { ApiError } from '../lib/client/api';

/** Small building blocks. Everything is rendered as text; nothing is markup. */

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {children}
    </div>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section
      {...(title ? { 'aria-label': title } : {})}
      className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4"
    >
      {title ? <h2 className="text-sm font-semibold text-slate-700">{title}</h2> : null}
      {children}
    </section>
  );
}

export function Table({
  label,
  columns,
  children,
}: {
  label: string;
  columns: readonly string[];
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table aria-label={label} className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-500">
            {columns.map((column) => (
              <th key={column} scope="col" className="px-2 py-1.5 font-medium whitespace-nowrap">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top">
          {children}
        </tbody>
      </table>
    </div>
  );
}

const tones = {
  good: 'bg-emerald-100 text-emerald-900',
  active: 'bg-sky-100 text-sky-900',
  waiting: 'bg-amber-100 text-amber-900',
  bad: 'bg-red-100 text-red-900',
  idle: 'bg-slate-100 text-slate-700',
} as const;

const statusTone: Readonly<Record<string, keyof typeof tones>> = {
  SUCCEEDED: 'good',
  APPROVED: 'good',
  ALLOW: 'good',
  RUNNING: 'active',
  STARTED: 'active',
  QUEUED: 'active',
  PENDING: 'waiting',
  WAITING_APPROVAL: 'waiting',
  AWAITING_APPROVAL: 'waiting',
  REQUIRE_APPROVAL: 'waiting',
  RETRY_SCHEDULED: 'waiting',
  SUSPENDED: 'waiting',
  PAUSED: 'waiting',
  FAILED: 'bad',
  DEAD_LETTERED: 'bad',
  TIMED_OUT: 'bad',
  ABANDONED: 'bad',
  DENIED: 'bad',
  DENY: 'bad',
  REJECTED: 'bad',
  UNVERIFIED: 'waiting',
  HUMAN_CONFIRMED: 'good',
  HUMAN_REJECTED: 'bad',
  INFERRED: 'waiting',
  OPT_OUT: 'bad',
  DO_NOT_CONTACT: 'bad',
};

export function Badge({ status }: { status: string }) {
  return (
    <span
      className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ${tones[statusTone[status] ?? 'idle']}`}
    >
      {status.replaceAll('_', ' ')}
    </span>
  );
}

const buttons = {
  primary: 'bg-slate-900 text-white hover:bg-slate-700',
  secondary: 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100',
  danger: 'border border-red-300 bg-white text-red-800 hover:bg-red-50',
} as const;

export function Button({
  variant = 'primary',
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof buttons }) {
  return (
    <button
      {...props}
      type={type}
      className={`rounded-md px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${buttons[variant]}`}
    />
  );
}

export const inputClass = 'rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm';

export function Field({
  label,
  hint,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
      {label}
      <input {...props} className={inputClass} />
      {hint ? <span className="text-xs font-normal text-slate-500">{hint}</span> : null}
    </label>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : 'Something went wrong';
  const fields = error instanceof ApiError ? error.fields : [];
  return (
    <div
      role="alert"
      className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900"
    >
      <p className="font-medium">{message}</p>
      {fields.length > 0 ? (
        <ul className="list-disc pl-5">
          {fields.map((field) => (
            <li key={`${field.path} ${field.message}`}>
              {field.path ? `${field.path}: ` : ''}
              {field.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export const Loading = () => <p className="text-sm text-slate-500">Loading…</p>;

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-slate-500">{children}</p>
);

/** Data of any origin, shown verbatim. */
export function JsonBlock({ value, label }: { value: unknown; label: string }) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-xs font-medium text-slate-500">{label}</figcaption>
      <pre className="max-h-80 overflow-auto rounded bg-slate-100 p-2 text-xs break-words whitespace-pre-wrap">
        {text}
      </pre>
    </figure>
  );
}

export function Facts({ items }: { items: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
      {items.map(([term, value]) => (
        <div key={term} className="flex flex-col">
          <dt className="text-slate-500">{term}</dt>
          <dd className="font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
