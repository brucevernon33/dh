import { Button, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthFrame } from '@/components/auth-frame';

export const metadata: Metadata = { title: 'The connection stopped' };

/** The address can contain any text. Thus, this page does not show it. */
export default function OAuthErrorPage() {
  return (
    <AuthFrame title="The connection stopped">
      <Notice tone="danger" title="This application cannot connect">
        <p>The request is not correct, is too old, or the application is not active.</p>
      </Notice>
      <p className="mt-5">Go back to the application and start again. Nothing changed here.</p>
      <Button asChild variant="outline" className="mt-5">
        <Link href="/home">Go to your home page</Link>
      </Button>
    </AuthFrame>
  );
}
