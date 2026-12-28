import type { ItemType } from '@dh/api/client';
import { Badge } from '@dh/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { NavLink } from '@/components/nav-link';
import { hrefWith } from '@/components/pager';
import { itemTypeNames } from '@/lib/text';

/** One report, removal, appeal or request in an admin list. */
export function Case({
  title,
  intro,
  state,
  actions,
  facts,
  as: Heading = 'h2',
}: {
  title: ReactNode;
  intro: string;
  state: { name: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' };
  actions?: ReactNode;
  facts: [label: string, value: string | null][];
  as?: 'h2' | 'h3';
}) {
  return (
    <li className="border-line border-t py-5 first:border-0">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <Heading className="font-medium text-lg tracking-normal [overflow-wrap:anywhere]">
            {title}
          </Heading>
          <p className="text-muted">{intro}</p>
        </div>
        <Badge tone={state.tone}>{state.name}</Badge>
      </div>
      <dl className="mt-3 grid gap-x-8 gap-y-2 [overflow-wrap:anywhere] sm:grid-cols-2">
        {facts.map(([label, value]) =>
          value ? (
            <div key={label}>
              <dt className="text-muted text-sm">{label}</dt>
              <dd className="whitespace-pre-line">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {actions ? <div className="mt-4 flex flex-wrap gap-2 empty:hidden">{actions}</div> : null}
    </li>
  );
}

/** Links to the public page of an item. A review has no page. */
export function ItemTitle({
  type,
  itemId,
  label,
}: {
  type: ItemType;
  itemId: string;
  label: string | null;
}) {
  if (!label) return `${itemTypeNames[type]} that you cannot see`;
  if (type === 'review') return `“${label}”`;
  if (type === 'agent') return label;
  const href =
    type === 'need'
      ? `/needs/${itemId}`
      : type === 'opportunity'
        ? `/opportunities/${itemId}`
        : `/profiles/${type === 'user' ? 'person' : 'organisation'}/${itemId}`;
  return (
    <Link href={href} className="underline-offset-4 hover:underline">
      {label}
    </Link>
  );
}

/** The links that select a part of a list. The first one is the default. */
export function Filter({
  path,
  name,
  label,
  current,
  options,
  query = {},
}: {
  path: string;
  name: string;
  label: string;
  current: string;
  options: [value: string, label: string][];
  query?: Record<string, string | undefined>;
}) {
  return (
    <nav aria-label={label} className="-mx-1 mb-3 flex flex-wrap gap-1">
      {options.map(([value, text], index) => (
        <NavLink
          key={value}
          href={hrefWith(path, { ...query, [name]: index === 0 ? undefined : value })}
          label={text}
          current={current === value}
        />
      ))}
    </nav>
  );
}
