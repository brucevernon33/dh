import { Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Brand } from '@/components/brand';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <div className="atmosphere min-h-dvh">
      <header className="shell py-4">
        <Brand />
      </header>
      <main id="main" className="shell">
        <EmptyState
          as="h1"
          className="mt-8"
          title="This page does not exist"
          action={
            <Button asChild>
              <Link href="/">Go to the start page</Link>
            </Button>
          }
        >
          <p className="text-ink">The address is not correct, or you cannot see this record.</p>
        </EmptyState>
      </main>
    </div>
  );
}
