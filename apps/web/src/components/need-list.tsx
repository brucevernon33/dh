import type { Need } from '@dh/api/client';
import { Badge } from '@dh/ui';
import Link from 'next/link';
import { rewardText } from '@/lib/money';
import {
  formatLastDay,
  needStatusNames,
  needTypeNames,
  placeText,
  scoreText,
  statusTone,
} from '@/lib/text';
import { NavLink } from './nav-link';

export function NeedTabs() {
  return (
    <nav aria-label="Needs" className="-mx-1 mb-4 flex flex-wrap gap-1">
      <NavLink href="/needs" label="Open needs" exact />
      <NavLink href="/needs/mine" label="Your needs" />
      <NavLink href="/searches" label="Saved searches" />
      <NavLink href="/trades" label="Completed trades" />
    </nav>
  );
}

export function NeedList({ needs, showStatus = false }: { needs: Need[]; showStatus?: boolean }) {
  return (
    <ul className="px-5 sm:px-8">
      {needs.map((need) => (
        <li key={need.id} className="border-line border-t first:border-0">
          <Link
            href={`/needs/${need.id}`}
            className="group flex flex-wrap items-center gap-x-6 gap-y-2 rounded-field py-5"
          >
            <span className="min-w-0 flex-1 basis-56">
              <span className="block text-2xl leading-tight tracking-display [overflow-wrap:anywhere] group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">
                {need.title}
              </span>
              <span className="mt-1 block text-muted [overflow-wrap:anywhere]">
                {needTypeNames[need.type]}, {placeText(need)}, until {formatLastDay(need.endsAt)}.{' '}
                {need.requesterName} ({scoreText(need.requester.score)})
              </span>
            </span>
            <span className="grid justify-items-start gap-1.5 sm:max-w-56 sm:justify-items-end sm:text-right">
              <span className="font-medium">{rewardText(need)}</span>
              {showStatus ? (
                <Badge tone={statusTone[need.status]}>{needStatusNames[need.status]}</Badge>
              ) : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
