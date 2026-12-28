import { Button } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthFrame } from '@/components/auth-frame';
import { ResetForm } from './reset-form';

export const metadata: Metadata = { title: 'Set a new password' };

export default async function ResetPasswordPage({ searchParams }: PageProps<'/reset-password'>) {
  const { token, error } = await searchParams;
  if (error || typeof token !== 'string' || !token) {
    return (
      <AuthFrame
        title="This link did not work"
        intro="The link is too old, or you used it before. Ask for a new link."
      >
        <Button asChild className="w-full">
          <Link href="/forgot-password">Ask for a new link</Link>
        </Button>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title="Set a new password" intro="This ends all your sessions on all devices.">
      <ResetForm token={token} />
    </AuthFrame>
  );
}
