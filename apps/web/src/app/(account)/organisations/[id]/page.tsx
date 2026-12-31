import type { FundableAgent, Member } from '@dh/api/client';
import { Avatar, Badge, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { LogoForm } from '@/components/image-form';
import { BackLink, Facts, PageHead, Panel, Section } from '@/components/page-head';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { canReadPayments } from '@/lib/organisation';
import {
  formatDate,
  imageAddress,
  memberRoleNames,
  statusTone,
  verificationNames,
} from '@/lib/text';
import { PayRule, StartRule, StopItem } from '../../agents/[id]/agent-actions';
import {
  CancelInvitation,
  ChangeRole,
  InviteMember,
  RemoveMember,
  RequestCheck,
  SetBudget,
} from '../member-actions';

const ROW =
  'flex flex-wrap items-center gap-x-4 gap-y-3 border-line border-b py-4 first:pt-0 last:border-0';

export const metadata: Metadata = { title: 'Organisation' };

export default async function OrganisationPage({ params }: PageProps<'/organisations/[id]'>) {
  const me = await requireMe();
  const api = await serverApi();
  const organisation = await orNotFound(api.organisations.get((await params).id));
  const logo = imageAddress(organisation.imageId);
  const isOwner = organisation.memberRole === 'owner';
  const isBuyer = organisation.memberRole === 'buyer';
  const [{ data: members }, invitations, agents, { data: countries }] = await Promise.all([
    api.organisations.members(organisation.id),
    isOwner ? api.organisations.invitations(organisation.id).then(({ data }) => data) : [],
    isBuyer ? api.organisations.agents(organisation.id).then(({ data }) => data) : [],
    api.countries(),
  ]);
  const currency = countries.find(({ code }) => code === organisation.countryCode)?.currency;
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
          title={
            <span className="flex flex-wrap items-center gap-4">
              <Avatar name={organisation.name} src={logo} className="size-16 text-xl" />
              {organisation.name}
            </span>
          }
          action={
            <Badge tone={statusTone[organisation.verificationStatus]}>
              {verificationNames[organisation.verificationStatus]}
            </Badge>
          }
        />
      </div>
      <Panel>
        <Facts items={facts} />
        {canReadPayments(organisation) ? (
          <Section
            id="payments"
            title="Payments"
            intro="The owners and the finance members see what the members paid for the organisation."
          >
            <Link href={`/organisations/${organisation.id}/payments`} className="text-link">
              See the payments
            </Link>
          </Section>
        ) : null}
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
        {isOwner || organisation.memberRole === 'admin' ? (
          <Section id="logo" title="Logo" intro="Signed-in people see it with your organisation.">
            <LogoForm organisationId={organisation.id} name={organisation.name} src={logo} />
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
                    {currency ? <Budget member={member} currency={currency} /> : null}
                  </span>
                  {isOwner && member.role === 'buyer' && currency ? (
                    <SetBudget
                      organisationId={organisation.id}
                      member={member}
                      currency={currency}
                    />
                  ) : null}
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
        {agents.length > 0 && currency ? (
          <Section
            id="agents"
            title="Agents"
            intro="You can pay the spending limits of these agents with your budget."
          >
            <ul>
              {agents.map((agent) => (
                <AgentLimits key={agent.id} agent={agent} currency={currency} />
              ))}
            </ul>
          </Section>
        ) : null}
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

/** Only an owner and the buyer get these values from the API. */
function Budget({ member, currency }: { member: Member; currency: string }) {
  if (member.role !== 'buyer' || member.spent === null) return null;
  return (
    <span className="block text-muted">
      {member.monthlyBudget === null
        ? 'No budget, thus no spending'
        : `${formatMoney(member.spent, currency)} of ${formatMoney(member.monthlyBudget, currency)} spent this month`}
    </span>
  );
}

function AgentLimits({ agent, currency }: { agent: FundableAgent; currency: string }) {
  const { rule } = agent;
  const isMine = rule?.isOwn === true;
  return (
    <li className={ROW}>
      <span className="min-w-0 flex-1 basis-56">
        <span className="block break-words">{agent.name}</span>
        <span className="text-muted">
          {rule === null
            ? 'No spending limits'
            : `${formatMoney(rule.spent, currency)} of ${formatMoney(rule.total, currency)} spent${
                isMine ? '' : ', paid by a different member'
              }`}
        </span>
      </span>
      {rule?.status === 'active' ? null : <StartRule agentId={agent.id} currency={currency} />}
      {isMine && rule.status === 'waiting' ? <PayRule id={rule.id} /> : null}
      {isMine ? <StopItem kind="rule" agentId="" id={rule.id} name="these limits" /> : null}
    </li>
  );
}
