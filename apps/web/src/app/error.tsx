'use client';

import { Brand } from '@/components/brand';
import { RouteError } from '@/components/route-error';

export default function RootError(props: { error: unknown; retry: () => void }) {
  return (
    <div className="atmosphere min-h-dvh">
      <header className="shell py-4">
        <Brand />
      </header>
      <main id="main" className="shell">
        <RouteError {...props} />
      </main>
    </div>
  );
}
