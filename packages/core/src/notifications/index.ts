import { type Db, schema, type Tx, withContext } from '@dh/db';
import { eq } from 'drizzle-orm';
import type { Email, Mailer } from '../identity/messages.ts';
import { opportunityToken } from '../opportunities/shared.ts';
import type { OutboxEvent } from '../outbox/index.ts';
import { consentToken } from '../referrals/shared.ts';
import { consentRequestEmail, noticeEmail, opportunityConsentEmail } from './messages.ts';

const {
  eventDeliveries,
  needs,
  organisationInvitations,
  referralCandidates,
  referrals,
  users,
  opportunities,
  opportunityCandidates,
} = schema;

export type NotificationOptions = { appName: string; baseUrl: string; mailer: Mailer };

const CONSUMER = 'email';

/** `to` tells which party gets the message. */
type Rule = { to: ('referrer' | 'requester' | 'candidate')[]; subject: string; line: string };
const REFERRAL_RULES: Record<string, Rule> = {
  'referral.consented': {
    to: ['requester', 'referrer'],
    subject: 'A referral has consent',
    line: 'The referred person gave consent. The requester has 30 days to answer.',
  },
  'referral.accepted': {
    to: ['referrer', 'candidate'],
    subject: 'A referral is accepted',
    line: 'The requester accepted the referral.',
  },
  'referral.succeeded': {
    to: ['referrer', 'candidate'],
    subject: 'A referral is successful',
    line: 'The requester confirmed the success of the referral.',
  },
  'referral.rejected': {
    to: ['referrer', 'candidate'],
    subject: 'A referral ended',
    line: 'The referral is rejected. The page shows the reason, if there is one.',
  },
  'referral.expired': {
    to: ['referrer', 'candidate'],
    subject: 'A referral ended',
    line: 'The referral got no answer in time.',
  },
  'referral.consent_removed': {
    to: ['referrer', 'requester'],
    subject: 'A person removed consent',
    line: 'The referred person removed consent. You must not use the contact data now.',
  },
  'dispute.opened': {
    to: ['referrer', 'requester'],
    subject: 'A referral has a dispute',
    line: 'A party opened a dispute. An administrator will examine it.',
  },
  'dispute.resolved': {
    to: ['referrer', 'requester'],
    subject: 'A dispute has a decision',
    line: 'An administrator decided the dispute.',
  },
  'reward.hold_ending': {
    to: ['referrer', 'requester'],
    subject: 'A reward for success goes back soon',
    line: 'The referral has no result yet. The page shows the date on which the reward for success goes back to the requester. Before that date, the requester can confirm the success, and each side can open a dispute.',
  },
  'reward.returned': {
    to: ['referrer', 'requester'],
    subject: 'A reward for success went back',
    line: 'The referral had no result 80 days after the acceptance. The reward for success goes back to the requester. The platform pays no reward for a later success.',
  },
  'review.created': {
    to: ['referrer', 'requester'],
    subject: 'You have a review',
    line: 'The other party of a referral wrote a review. You can reply to it on the page.',
  },
};
const NEED_RULES: Record<string, Pick<Rule, 'subject' | 'line'>> = {
  'need.returned': {
    subject: 'A need came back to you',
    line: 'An approver returned the need. The page shows the reason.',
  },
  'need.published': { subject: 'A need is public', line: 'The need is public now.' },
};

/** Messages to one person. The payload has the `userId`. */
const PERSON_RULES: Record<string, Pick<Rule, 'subject' | 'line'> & { path: string }> = {
  // The event has the need. The link then opens the need, not this path.
  'search.matched': {
    subject: 'A new need agrees with your search',
    line: 'A new need agrees with a search that you saved. You can stop these messages on the page of your saved searches.',
    path: '/searches',
  },
  'opportunity.consented': {
    subject: 'Your opportunity is public',
    line: 'The person gave consent. Requesters can see your opportunity now.',
    path: '/opportunities/mine',
  },
  'opportunity.stopped': {
    subject: 'Your opportunity stopped',
    line: 'The person did not give consent, or removed it. We deleted the data of the person.',
    path: '/opportunities/mine',
  },
  'opportunity.requested': {
    subject: 'A requester asks for your opportunity',
    line: 'A requester wants your opportunity for a need. Accept or refuse the request on the page.',
    path: '/opportunities/mine',
  },
  'opportunity.accepted': {
    subject: 'A referrer accepted your request',
    line: 'The referrer sent a referral for your need. You see it after the person gives consent.',
    path: '/opportunities',
  },
  'opportunity.refused': {
    subject: 'A referrer refused your request',
    line: 'The referrer refused your request for an opportunity. You can look for a different one.',
    path: '/opportunities',
  },
  'opportunity.closed': {
    subject: 'An opportunity that you asked for stopped',
    line: 'The opportunity stopped before your request got an answer. You can look for a different one.',
    path: '/opportunities',
  },
  'item.removed': {
    subject: 'We removed an item from public view',
    line: 'An administrator hid or deleted one of your items. The page shows the reason. You can appeal against the decision there.',
    path: '/moderation',
  },
  'country.checked': {
    subject: 'We examined your country',
    line: 'Your phone number or payment method was from a different country. An administrator examined it. The page shows the price of your country. A plan that you paid does not change.',
    path: '/plan',
  },
  'user.warned': {
    subject: 'You have a warning',
    line: 'A moderator sent you a warning. The page shows the reason. More violations can stop your account.',
    path: '/moderation',
  },
  'item.restored': {
    subject: 'Your item is public again',
    line: 'An administrator restored one of your items.',
    path: '/moderation',
  },
  'appeal.resolved': {
    subject: 'Your appeal has a decision',
    line: 'An administrator decided your appeal.',
    path: '/moderation',
  },
  'report.resolved': {
    subject: 'We examined your report',
    line: 'A moderator examined an item that you reported. Thank you for your help.',
    path: '/needs',
  },
  'privacy.resolved': {
    subject: 'Your privacy request has a decision',
    line: 'An administrator decided your privacy request.',
    path: '/my-data',
  },
  'sign_up.approved': {
    subject: 'Your account is ready',
    line: 'An administrator examined your account. You can sign in now.',
    path: '/sign-in',
  },
  'organisation.resolved': {
    subject: 'The check of your organisation is complete',
    line: 'An administrator examined your organisation. The page shows the result.',
    path: '/organisations',
  },
  'partner.resolved': {
    subject: 'Your partner request has a decision',
    line: 'An administrator examined your partner or one of its applications. The page shows the state.',
    path: '/partner',
  },
  'plan.ending': {
    subject: 'Your plan ends soon',
    line: 'Your yearly plan ends in less than 30 days. If you permitted automatic renewal, we charge you one day before the end. The page shows the price of the next year, and you can stop the renewal there. Without it, open the page to pay for the next year.',
    path: '/plan',
  },
  'plan.renewal_failed': {
    subject: 'We could not renew your plan',
    line: 'Your bank or card did not permit the payment. We try again each day until 3 days after the end of your plan. You can also pay on the page.',
    path: '/plan',
  },
  'plan.renewal_stopped': {
    subject: 'Your plan does not renew automatically now',
    line: 'The price, your country or the payment method changed, or we got no payment. Nothing was charged. Open the page to pay for the next year.',
    path: '/plan',
  },
  'promotion.won': {
    subject: 'You won a sponsored position',
    line: 'Your bid won. Pay in one hour, or the position becomes free for other users.',
    path: '/promotions',
  },
  'promotion.lost': {
    subject: 'Your bid did not win',
    line: 'Other bids were higher, or your need is not public now. You pay nothing. You can possibly buy a free position on the page.',
    path: '/promotions',
  },
  'agent.approval_needed': {
    subject: 'Your agent asks for an approval',
    line: 'Your agent wants to buy something above the value that you set. Approve or refuse the order in 24 hours.',
    path: '/agents',
  },
  'agent.tested': {
    subject: 'The test of your agent is complete',
    line: 'The platform sent a test task to your agent. The page shows the result.',
    path: '/agents',
  },
  'agent.stopped': {
    subject: 'We stopped your agent',
    line: 'An administrator stopped your agent. The page shows the reason. The money that the agent did not use goes back to you.',
    path: '/agents',
  },
  'reward.available': {
    subject: 'A reward is available',
    line: 'You earned a reward. You can ask for a payout now.',
    path: '/earnings',
  },
  'refund.sent': {
    subject: 'A refund is on its way',
    line: 'We sent a refund to your payment provider.',
    path: '/payments',
  },
  'payout.sent': {
    subject: 'A payout is on its way',
    line: 'We sent your payout to the payment provider.',
    path: '/earnings',
  },
};

async function personEmails(
  tx: Tx,
  topic: string,
  userId: string,
  { appName, baseUrl }: NotificationOptions,
  path?: string,
): Promise<Email[]> {
  const rule = PERSON_RULES[topic];
  const to = rule && (await activeEmail(tx, userId));
  return to ? [noticeEmail(appName, baseUrl, to, path ? { ...rule, path } : rule)] : [];
}

async function referralEmails(
  tx: Tx,
  topic: string,
  id: string,
  { appName, baseUrl }: NotificationOptions,
  /** The party that caused the event. It gets no message. */
  except: unknown,
): Promise<Email[]> {
  const [row] = await tx
    .select({
      status: referrals.status,
      referrerId: referrals.referrerId,
      candidateUserId: referrals.candidateUserId,
      authorId: needs.authorId,
      testPartnerId: needs.testPartnerId,
      candidateEmail: referralCandidates.email,
    })
    .from(referrals)
    .innerJoin(needs, eq(needs.id, referrals.needId))
    .innerJoin(referralCandidates, eq(referralCandidates.referralId, referrals.id))
    .where(eq(referrals.id, id));
  // Test data sends no email (rule 10.17).
  if (!row || row.testPartnerId !== null) return [];
  if (topic === 'referral.sent') {
    // The event can come late. Do not ask a person who already answered.
    if (row.status !== 'sent') return [];
    const url = new URL(`/consent/${consentToken(id)}`, baseUrl).href;
    return [consentRequestEmail(appName, row.candidateEmail, url)];
  }
  const rule = REFERRAL_RULES[topic];
  if (!rule) return [];
  const ids = {
    referrer: row.referrerId,
    requester: row.authorId,
    candidate: row.candidateUserId,
  };
  const emails: Email[] = [];
  if (topic === 'referral.accepted' && row.candidateUserId === null) {
    const notice = {
      subject: 'Your contact data is released',
      line: 'The requester accepted your referral and can see your contact data now. You can remove your consent on the page.',
      path: `/consent/${consentToken(id)}`,
    };
    emails.push(noticeEmail(appName, baseUrl, row.candidateEmail, notice));
  }
  for (const party of rule.to) {
    if (party === except) continue;
    const to = ids[party] && (await activeEmail(tx, ids[party]));
    const notice = { subject: rule.subject, line: rule.line, path: `/referrals/${id}` };
    if (to) emails.push(noticeEmail(appName, baseUrl, to, notice));
  }
  return emails;
}

/** Asks the person of an opportunity for consent (rule 5.4). */
async function opportunityEmails(
  tx: Tx,
  id: string,
  { appName, baseUrl }: NotificationOptions,
): Promise<Email[]> {
  const [row] = await tx
    .select({ status: opportunities.status, email: opportunityCandidates.email })
    .from(opportunities)
    .innerJoin(opportunityCandidates, eq(opportunityCandidates.opportunityId, opportunities.id))
    .where(eq(opportunities.id, id));
  // The event can come late. Do not ask a person who already answered.
  if (row?.status !== 'waiting') return [];
  const url = new URL(`/consent/opportunity/${opportunityToken(id)}`, baseUrl).href;
  return [opportunityConsentEmail(appName, row.email, url)];
}

/** The message contains no name, because a person can write a message in the name. */
async function invitationEmails(
  tx: Tx,
  id: string,
  { appName, baseUrl }: NotificationOptions,
): Promise<Email[]> {
  const [invitation] = await tx
    .select({ email: organisationInvitations.email, invitedBy: organisationInvitations.invitedBy })
    .from(organisationInvitations)
    .where(eq(organisationInvitations.id, id));
  // The email is empty after the end. Test data and a suspended person send no email.
  if (!invitation?.email || !(await activeEmail(tx, invitation.invitedBy))) return [];
  const notice = {
    subject: 'An organisation invited you',
    line: 'An organisation asks you to become a member. Sign in with this email address, or make an account with it. The page then shows the invitation for 14 days.',
    path: '/organisations',
  };
  return [noticeEmail(appName, baseUrl, invitation.email, notice)];
}

async function activeEmail(tx: Tx, userId: string): Promise<string | null> {
  const [user] = await tx
    .select({ email: users.email, status: users.status, testPartnerId: users.testPartnerId })
    .from(users)
    .where(eq(users.id, userId));
  return user?.status === 'active' && user.testPartnerId === null ? user.email : null;
}

async function needEmails(
  tx: Tx,
  topic: string,
  id: string,
  { appName, baseUrl }: NotificationOptions,
): Promise<Email[]> {
  const rule = NEED_RULES[topic];
  if (!rule) return [];
  const [need] = await tx
    .select({ authorId: needs.authorId, organisationId: needs.organisationId })
    .from(needs)
    .where(eq(needs.id, id));
  // An individual published the need directly, and needs no message.
  if (!need || need.organisationId === null) return [];
  const to = await activeEmail(tx, need.authorId);
  return to ? [noticeEmail(appName, baseUrl, to, { ...rule, path: `/needs/${id}` })] : [];
}

/**
 * Sends the messages of one outbox event. Delivery to this function is at least once. The row in
 * `event_deliveries` prevents a second message. If the mail server fails, the transaction removes
 * the row, and the queue tries again.
 */
export function deliver(
  db: Db,
  event: Pick<OutboxEvent, 'id' | 'topic' | 'payload'>,
  options: NotificationOptions,
): Promise<void> {
  const { invitationId, needId, opportunityId, referralId, userId } = event.payload;
  const isAlert = event.topic === 'search.matched';
  return withContext(db, 'system', async (tx) => {
    const emails =
      typeof invitationId === 'string'
        ? await invitationEmails(tx, invitationId, options)
        : typeof referralId === 'string'
          ? await referralEmails(tx, event.topic, referralId, options, event.payload.writtenBy)
          : typeof needId === 'string' && !isAlert
            ? await needEmails(tx, event.topic, needId, options)
            : typeof userId === 'string'
              ? await personEmails(
                  tx,
                  event.topic,
                  userId,
                  options,
                  isAlert
                    ? `/needs/${needId}`
                    : opportunityId
                      ? `/opportunities/${opportunityId}`
                      : undefined,
                )
              : typeof opportunityId === 'string'
                ? await opportunityEmails(tx, opportunityId, options)
                : [];
    if (emails.length === 0) return;
    const isFirst = await tx
      .insert(eventDeliveries)
      .values({ eventId: event.id, consumer: CONSUMER })
      .onConflictDoNothing()
      .returning({ eventId: eventDeliveries.eventId });
    if (isFirst.length === 0) return;
    for (const email of emails) await options.mailer.send(email);
  });
}
