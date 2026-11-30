'use client';

import {
  loginResponseSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  registerResponseSchema,
} from '@growthpilot/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, type SubmitEvent } from 'react';

import { apiRequest } from '../lib/client/api';
import { useAction } from './use-resource';
import { Button, ErrorNote, Field } from './ui';

const unchanging = () => () => undefined;

/** False on the server and until the page's scripts run. */
const useInteractive = () =>
  useSyncExternalStore(
    unchanging,
    () => true,
    () => false,
  );

export function CredentialsForm({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const action = useAction();
  const interactive = useInteractive();
  const registering = mode === 'register';

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    void action.run(async () => {
      const body = { email, password };
      if (registering) {
        await apiRequest('/auth/register', registerResponseSchema, { method: 'POST', body });
      }
      await apiRequest('/auth/login', loginResponseSchema, { method: 'POST', body });
      router.replace('/runs');
    });
  };

  return (
    <main className="mx-auto flex max-w-sm flex-col gap-4 px-6 py-24">
      <h1 className="text-2xl font-semibold tracking-tight">
        {registering ? 'Create an account' : 'Sign in'}
      </h1>
      {/* `post`, so that a submission before the scripts load never puts the password in a URL. */}
      <form method="post" onSubmit={submit} className="flex flex-col gap-3">
        <Field
          label="Email"
          type="email"
          name="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
        />
        <Field
          label="Password"
          type="password"
          name="password"
          autoComplete={registering ? 'new-password' : 'current-password'}
          required
          maxLength={PASSWORD_MAX_LENGTH}
          {...(registering
            ? {
                minLength: PASSWORD_MIN_LENGTH,
                hint: `At least ${String(PASSWORD_MIN_LENGTH)} characters.`,
              }
            : {})}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
        <ErrorNote error={action.error} />
        <Button type="submit" disabled={!interactive || action.busy}>
          {registering ? 'Create account' : 'Sign in'}
        </Button>
      </form>
      <p className="text-sm text-slate-600">
        {registering ? 'Already registered? ' : 'No account yet? '}
        <Link href={registering ? '/login' : '/register'} className="font-medium underline">
          {registering ? 'Sign in' : 'Create an account'}
        </Link>
      </p>
    </main>
  );
}
