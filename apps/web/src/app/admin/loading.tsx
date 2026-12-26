import { Skeleton } from '@dh/ui';
import { DataPanel } from '@/components/admin-parts';

export default function Loading() {
  return (
    <div role="status">
      <span className="sr-only">The page loads.</span>
      <Skeleton className="mb-6 h-10 w-52" />
      <DataPanel>
        {[1, 2, 3, 4, 5, 6].map((row) => (
          <div
            key={row}
            className="grid h-13 grid-cols-[2fr_1fr] items-center gap-6 border-line border-b last:border-0 sm:grid-cols-[2fr_1fr_1fr_1fr]"
          >
            <Skeleton />
            <Skeleton />
            <Skeleton className="hidden sm:block" />
            <Skeleton className="hidden sm:block" />
          </div>
        ))}
      </DataPanel>
    </div>
  );
}
