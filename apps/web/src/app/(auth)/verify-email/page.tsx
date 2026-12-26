import { Button } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthFrame } from '@/components/auth-frame';
import { VerifyRequestForm } from './verify-request-form';

export const metadata: Metadata = { title: 'Confirm your email' };

export default async function VerifyEmailPage({ searchParams }: PageProps<'/verify-email'>) {
  const { error, verified } = await searchParams;

  if (error) {
    return (
      <AuthFrame
        title="This link did not work"
        intro="The link is too old, or you used it before. If your address is already confirmed, sign in. If not, ask for a new link."
      >
        <VerifyRequestForm />
      </AuthFrame>
    );
  }
  if (verified) {
    return (
      <AuthFrame title="Your email is confirmed" intro="You can sign in now.">
        <Button asChild className="w-full">
          <Link href="/sign-in">Sign in</Link>
        </Button>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame
      title="Confirm your email"
      intro="Enter your address and we send you a new confirmation link."
    >
      <VerifyRequestForm />
    </AuthFrame>
  );
}
