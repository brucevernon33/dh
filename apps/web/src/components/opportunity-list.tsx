import type { Opportunity } from '@dh/api/client';
import { Badge } from '@dh/ui';
import Link from 'next/link';
import { NavLink } from '@/components/nav-link';
import { countryName, formatLastDay, opportunityStatusNames } from '@/lib/text';

export const opportunityTone = { waiting: 'warn', public: 'ok', stopped: 'neutral' } as const;

export function OpportunityTabs() {
  return (
    <nav aria-label="Opportunities" className="-mx-1 mb-3 flex flex-wrap gap-1">
      <NavLink href="/opportunities" label="Public" exact />
      <NavLink href="/opportunities/mine" label="Yours" />
    </nav>
  );
}

export function OpportunityList({
  items,
  showStatus = false,
}: {
  items: Opportunity[];
  showStatus?: boolean;
}) {
  return (
    <ul>
      {items.map((item) => (
        <li
          key={item.id}
          className="flex flex-wrap items-center gap-x-4 gap-y-2 border-line border-b py-5 last:border-0"
        >
          <div className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
            <Link href={`/opportunities/${item.id}`} className="text-link text-xl">
              {item.title}
            </Link>
            <p className="text-muted">
              {item.category}, {item.city ? `${item.city}, ` : ''}
              {countryName(item.countryCode)}. Last day {formatLastDay(item.endsAt)}
            </p>
          </div>
          {showStatus ? (
            <Badge tone={opportunityTone[item.status]}>{opportunityStatusNames[item.status]}</Badge>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
