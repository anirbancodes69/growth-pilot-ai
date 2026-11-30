import type { Metadata } from 'next';

import { CredentialsForm } from '../../components/credentials-form';

export const metadata: Metadata = { title: 'Sign in · GrowthPilot AI' };

export default function LoginPage() {
  return <CredentialsForm mode="login" />;
}
