import type { Referral } from '@dh/api/client';
import { Badge } from '@dh/ui';
import Link from 'next/link';
import { formatDate, referralStatusNames, statusTone } from '@/lib/text';

const roleText: Record<Referral['role'], string> = {
  referrer: 'You sent it',
  requester: 'You received it',
  candidate: 'It is about you',
};

/** The name of the person, if the signed-in user can see it. */
export const candidateName = (referral: Referral) =>
  referral.candidate?.name ??
  (referral.role === 'candidate' ? 'You' : `A person from ${referral.referrerName}`);

export function ReferralList({ referrals }: { referrals: Referral[] }) {
  return (
    <ul className="px-5 sm:px-8">
      {referrals.map((referral) => (
        <li key={referral.id} className="border-line border-t first:border-0">
          <Link
            href={`/referrals/${referral.id}`}
            className="group flex flex-wrap items-center gap-x-6 gap-y-2 rounded-field py-5"
          >
            <span className="min-w-0 flex-1 basis-56">
              <span className="block text-2xl leading-tight tracking-display [overflow-wrap:anywhere] group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">
                {candidateName(referral)}
              </span>
              <span className="mt-1 block text-muted [overflow-wrap:anywhere]">
                {referral.need.title}. {roleText[referral.role]}, {formatDate(referral.createdAt)}
              </span>
            </span>
            <span className="flex flex-wrap gap-2">
              {referral.dispute?.status === 'open' ? <Badge tone="danger">Dispute</Badge> : null}
              <Badge tone={statusTone[referral.status]}>
                {referralStatusNames[referral.status]}
              </Badge>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
