import { cn } from '@dh/ui';
import type { ReactNode } from 'react';

export function AdminHead({
  title,
  intro,
  action,
}: {
  title: string;
  intro?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div>
        <h1 className="text-[2.125rem] leading-tight">{title}</h1>
        {intro ? <p className="text-muted">{intro}</p> : null}
      </div>
      {action}
    </div>
  );
}

/** An opaque panel for dense data. It has no blur and no animation. */
export function DataPanel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn('rounded-panel border border-line bg-surface px-4 py-1.5 sm:px-6', className)}
    >
      {children}
    </div>
  );
}
