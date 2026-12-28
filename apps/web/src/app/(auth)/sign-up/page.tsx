import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthFrame } from '@/components/auth-frame';
import { getMe, serverApi } from '@/lib/api';
import { SignUpForm } from './sign-up-form';

export const metadata: Metadata = { title: 'Create an account' };

export default async function SignUpPage() {
  if (await getMe().catch(() => null)) redirect('/home');
  const countries = (await (await serverApi()).countries()).data;
  return (
    <AuthFrame
      title="Create your account"
      intro="One account lets you post needs and send referrals."
    >
      <SignUpForm countries={countries} />
    </AuthFrame>
  );
}
