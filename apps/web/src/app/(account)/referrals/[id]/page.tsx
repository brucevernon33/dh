import type { Referral } from '@dh/api/client';
import { Badge, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { BackLink, Facts, PageHead, Panel } from '@/components/page-head';
import { candidateName } from '@/components/referral-list';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { formatDate, partyNames, referralStatusNames, statusTone } from '@/lib/text';
import { ReferralActions } from './referral-actions';

export const metadata: Metadata = { title: 'Referral' };

/** Tells the person what occurs next. */
function nextStep({ role, status, expiresAt }: Referral): string | null {
  if (status === 'sent') {
    return `The referred person must give consent before ${formatDate(expiresAt)}.`;
  }
  if (status === 'consented') {
    return role === 'requester'
      ? `Accept or reject this referral before ${formatDate(expiresAt)}. You see the contact data after you accept and pay.`
      : `The requester must answer before ${formatDate(expiresAt)}.`;
  }
  if (status === 'accepted' || status === 'in_progress') {
    return role === 'requester'
      ? 'Confirm the success when the condition of the need is true.'
      : 'The requester confirms the success when the condition of the need is true.';
  }
  return null;
}

export default async function ReferralPage({ params }: PageProps<'/referrals/[id]'>) {
  await requireMe();
  const api = await serverApi();
  const referral = await orNotFound(api.referrals.get((await params).id));
  const need = referral.actions.includes('accept')
    ? await orNotFound(api.needs.get(referral.need.id))
    : null;
  const cost = need && formatMoney((need.acceptedFee ?? 0) + (need.successFee ?? 0), need.currency);
  const { candidate, dispute } = referral;
  const isRequester = referral.role === 'requester';
  const next = dispute?.status === 'open' ? null : nextStep(referral);
  const facts: [string, ReactNode][] = [
    [
      'Need',
      <Link key="need" href={`/needs/${referral.need.id}`} className="text-link">
        {referral.need.title}
      </Link>,
    ],
    ['Requester', referral.need.requesterName],
    ['Referrer', referral.referrerName],
    ['Email', candidate?.email ?? 'Hidden'],
    ['Phone number', candidate ? (candidate.phoneNumber ?? 'Not given') : 'Hidden'],
    ['Note', referral.note ?? 'No note'],
    ['Sent', formatDate(referral.createdAt)],
    ['Consent', referral.consentedAt ? formatDate(referral.consentedAt) : 'Not given'],
    ...(referral.consentRemovedAt
      ? ([['Consent removed', formatDate(referral.consentRemovedAt)]] as [string, ReactNode][])
      : []),
    ...(referral.acceptedAt
      ? ([['Accepted', formatDate(referral.acceptedAt)]] as [string, ReactNode][])
      : []),
    ['Protected until', formatDate(referral.protectedUntil)],
  ];

  return (
    <>
      <BackLink href={isRequester ? `/needs/${referral.need.id}` : '/referrals'}>
        {isRequester ? referral.need.title : 'All referrals'}
      </BackLink>
      <div className="-mt-6">
        <PageHead
          title={candidateName(referral)}
          intro={next ?? undefined}
          action={
            <Badge tone={statusTone[referral.status]}>{referralStatusNames[referral.status]}</Badge>
          }
        />
      </div>
      {referral.reason ? (
        <Notice
          title={
            referral.closedBy ? `${partyNames[referral.closedBy]} closed this referral` : 'Reason'
          }
          className="mb-5"
        >
          {referral.reason}
        </Notice>
      ) : null}
      {dispute ? (
        <Notice
          tone={dispute.status === 'open' ? 'warn' : 'neutral'}
          title={
            dispute.status === 'open'
              ? `${partyNames[dispute.openedAs]} opened a dispute`
              : `The decision of the dispute is for ${
                  dispute.decidedFor === 'referrer' ? 'the referrer' : 'the requester'
                }`
          }
          className="mb-5"
        >
          <p>{dispute.reason}</p>
          {dispute.decision ? <p className="mt-2">Decision: {dispute.decision}</p> : null}
          {dispute.status === 'open' ? (
            <p className="mt-2">An administrator examines it. No other change is possible now.</p>
          ) : null}
        </Notice>
      ) : null}
      <ReferralActions id={referral.id} actions={referral.actions} cost={cost} />
      <Panel>
        <Facts items={facts} />
      </Panel>
    </>
  );
}
