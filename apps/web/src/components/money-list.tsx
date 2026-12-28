import Link from 'next/link';
import type { ReactNode } from 'react';

type Item = {
  id: string;
  title: string;
  href?: string;
  detail: string;
  amount: string;
  badge: ReactNode;
};

/** A list of amounts with their state. */
export function MoneyList({ items }: { items: Item[] }) {
  return (
    <ul className="px-5 sm:px-8">
      {items.map((item) => (
        <li
          key={item.id}
          className="flex flex-wrap items-center gap-x-6 gap-y-2 border-line border-t py-5 first:border-0"
        >
          <div className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
            <p className="font-medium text-lg">
              {item.href ? (
                <Link href={item.href} className="text-link">
                  {item.title}
                </Link>
              ) : (
                item.title
              )}
            </p>
            <p className="text-muted">{item.detail}</p>
          </div>
          <span className="text-xl tabular-nums">{item.amount}</span>
          {item.badge}
        </li>
      ))}
    </ul>
  );
}
