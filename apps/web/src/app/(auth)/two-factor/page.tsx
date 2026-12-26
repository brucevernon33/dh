import type { Metadata } from 'next';
import { AuthFrame } from '@/components/auth-frame';
import { safeNextPath } from '@/lib/next-path';
import { TwoFactorForm } from './two-factor-form';

export const metadata: Metadata = { title: 'Enter your code' };

export default async function TwoFactorPage({ searchParams }: PageProps<'/two-factor'>) {
  const next = safeNextPath((await searchParams).next);
  return (
    <AuthFrame title="Enter your code" intro="Your account has a second step at sign-in.">
      <TwoFactorForm next={next} />
    </AuthFrame>
  );
}
