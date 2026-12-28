import Link from 'next/link';
import type { ReactNode } from 'react';

export function PageHead({
  title,
  intro,
  action,
}: {
  title: ReactNode;
  intro?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mt-6 mb-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-4 sm:mt-10">
      <div>
        <h1 className="text-[clamp(2.125rem,4.4vw,3.5rem)] leading-[1.04] [overflow-wrap:anywhere]">
          {title}
        </h1>
        {intro ? <p className="mt-2 max-w-[56ch] text-lg">{intro}</p> : null}
      </div>
      {action}
    </div>
  );
}

/** One part of a settings page: the subject at the left and the controls at the right. */
export function Section({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="grid gap-x-12 gap-y-5 border-line border-t p-5 py-7 first:border-0 sm:p-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
    >
      <div>
        <h2 id={id} className="text-2xl leading-tight">
          {title}
        </h2>
        {intro ? <p className="mt-1.5 max-w-[42ch] text-muted">{intro}</p> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export function Panel({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <div id={id} className="rounded-card border border-edge bg-surface shadow-lift">
      {children}
    </div>
  );
}

/** Put a PageHead in a "-mt-6" box after this link. */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <p className="mt-4">
      <Link href={href} className="inline-flex min-h-11 items-center text-link">
        {children}
      </Link>
    </p>
  );
}

export function Facts({ items }: { items: [label: string, value: ReactNode][] }) {
  return (
    <dl className="px-5 sm:px-8">
      {items.map(([label, value]) => (
        <div
          key={label}
          className="grid gap-x-8 border-line border-t py-4 first:border-0 sm:grid-cols-[14rem_minmax(0,1fr)]"
        >
          <dt className="text-muted">{label}</dt>
          <dd className="whitespace-pre-line text-lg [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
