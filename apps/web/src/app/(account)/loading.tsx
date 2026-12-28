import { Skeleton } from '@dh/ui';

export default function Loading() {
  return (
    <div role="status" className="mt-6 sm:mt-10">
      <span className="sr-only">The page loads.</span>
      <Skeleton className="h-12 w-72 max-w-full" />
      <Skeleton className="mt-4 h-5 w-96 max-w-full" />
      <div className="mt-9 grid gap-6 rounded-card border border-edge bg-surface p-8 shadow-lift">
        {['a', 'b', 'c'].map((row) => (
          <div key={row} className="grid gap-3 sm:grid-cols-[2fr_3fr]">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-12 rounded-field" />
          </div>
        ))}
      </div>
    </div>
  );
}
