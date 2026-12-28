import { Button } from '@dh/ui';
import Link from 'next/link';

type Query = Record<string, string | undefined>;

export function hrefWith(path: string, query: Query): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  return params.size > 0 ? `${path}?${params}` : path;
}

/** Lists use a cursor. Thus, a person goes forward, or back to the first page. */
export function Pager({
  path,
  query,
  nextCursor,
  cursorName = 'cursor',
}: {
  path: string;
  query: Query;
  nextCursor: string | undefined;
  /** For a page with two lists. */
  cursorName?: string;
}) {
  if (!nextCursor && !query.cursor) return null;
  return (
    <nav aria-label="Pages" className="mt-4 flex flex-wrap justify-end gap-2">
      {query.cursor ? (
        <Button asChild variant="quiet">
          <Link href={hrefWith(path, { ...query, cursor: undefined })}>First page</Link>
        </Button>
      ) : null}
      {nextCursor ? (
        <Button asChild variant="outline">
          <Link href={hrefWith(path, { ...query, cursor: undefined, [cursorName]: nextCursor })}>
            Next page
          </Link>
        </Button>
      ) : null}
    </nav>
  );
}

/** Reads one text value from the address. */
export function one(value: string | string[] | undefined): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  return first?.trim() || undefined;
}
