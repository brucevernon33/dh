import { Badge, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import { BackLink, Facts, PageHead, Panel, Section } from '@/components/page-head';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { formatDate, memberRoleNames, statusTone, verificationNames } from '@/lib/text';
import {
  CancelInvitation,
  ChangeRole,
  InviteMember,
  RemoveMember,
  RequestCheck,
} from '../member-actions';

const ROW =
  'flex flex-wrap items-center gap-x-4 gap-y-3 border-line border-b py-4 first:pt-0 last:border-0';

export const metadata: Metadata = { title: 'Organisation' };

export default async function OrganisationPage({ params }: PageProps<'/organisations/[id]'>) {
  const me = await requireMe();
  const api = await serverApi();
  const organisation = await orNotFound(api.organisations.get((await params).id));
  const isOwner = organisation.memberRole === 'owner';
  const [{ data: members }, invitations] = await Promise.all([
    api.organisations.members(organisation.id),
    isOwner ? api.organisations.invitations(organisation.id).then(({ data }) => data) : [],
  ]);
  const facts: [string, string][] = [
    ['Your role', memberRoleNames[organisation.memberRole]],
    ['Country', organisation.countryCode],
    ['Registration number', organisation.registrationNumber ?? 'Not given'],
    ['Tax number', organisation.taxNumber ?? 'Not given'],
    ['Added', formatDate(organisation.createdAt)],
  ];
  return (
    <>
      <BackLink href="/organisations">All organisations</BackLink>
      <div className="-mt-6">
        <PageHead
          title={organisation.name}
          action={
            <Badge tone={statusTone[organisation.verificationStatus]}>
              {verificationNames[organisation.verificationStatus]}
            </Badge>
          }
        />
      </div>
      <Panel>
        <Facts items={facts} />
        {isOwner && ['unverified', 'rejected'].includes(organisation.verificationStatus) ? (
          <Section
            id="check"
            title="Check of the organisation"
            intro="An administrator compares the numbers with the public register. Only a verified organisation can have agents."
          >
            {organisation.verificationReason ? (
              <Notice tone="danger" className="mb-5" title="The last check failed">
                <p>{organisation.verificationReason}</p>
              </Notice>
            ) : null}
            <RequestCheck organisation={organisation} />
          </Section>
        ) : null}
        <Section
          id="members"
          title="Members"
          intro="Records stay with the organisation when a member goes."
        >
          <ul className="mb-5">
            {members.map((member) => {
              const isMe = member.userId === me.user.id;
              return (
                <li key={member.id} className={ROW}>
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block break-words">
                      {member.name}
                      {isMe ? ' (you)' : ''}
                    </span>
                    <span className="text-muted">
                      {memberRoleNames[member.role]}, since {formatDate(member.createdAt)}
                    </span>
                  </span>
                  {isOwner ? <ChangeRole organisationId={organisation.id} member={member} /> : null}
                  {isOwner || isMe ? (
                    <RemoveMember organisationId={organisation.id} member={member} isMe={isMe} />
                  ) : null}
                </li>
              );
            })}
          </ul>
          {isOwner ? <InviteMember organisationId={organisation.id} /> : null}
        </Section>
        {invitations.length > 0 ? (
          <Section
            id="invitations"
            title="Open invitations"
            intro="An invitation ends after 14 days."
          >
            <ul>
              {invitations.map((invitation) => (
                <li key={invitation.id} className={ROW}>
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block break-words">{invitation.email}</span>
                    <span className="text-muted">
                      {memberRoleNames[invitation.role]}, ends {formatDate(invitation.expiresAt)}
                    </span>
                  </span>
                  <CancelInvitation organisationId={organisation.id} invitation={invitation} />
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
      </Panel>
    </>
  );
}
