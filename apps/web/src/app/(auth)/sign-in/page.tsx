import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthFrame } from '@/components/auth-frame';
import { getMe } from '@/lib/api';
import { safeNextPath } from '@/lib/next-path';
import { SignInForm } from './sign-in-form';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage({ searchParams }: PageProps<'/sign-in'>) {
  const next = safeNextPath((await searchParams).next);
  if (await getMe().catch(() => null)) redirect(next);
  return (
    <AuthFrame title="Sign in">
      <SignInForm next={next} />
    </AuthFrame>
  );
}
