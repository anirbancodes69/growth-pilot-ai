import type { Metadata } from 'next';

import { CredentialsForm } from '../../components/credentials-form';

export const metadata: Metadata = { title: 'Create an account · GrowthPilot AI' };

export default function RegisterPage() {
  return <CredentialsForm mode="register" />;
}
