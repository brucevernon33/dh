import { Button, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Panel } from '@/components/page-head';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <div className="mt-6 sm:mt-10">
      <Panel>
        <EmptyState
          as="h1"
          title="This page does not exist"
          action={
            <Button asChild>
              <Link href="/home">Go to home</Link>
            </Button>
          }
        >
          <p>The address is not correct, or you cannot see this record.</p>
        </EmptyState>
      </Panel>
    </div>
  );
}
