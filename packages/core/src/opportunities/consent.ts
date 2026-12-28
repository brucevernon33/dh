import { randomInt, timingSafeEqual } from 'node:crypto';
import { contactData, type Db, schema, type Tx, withConsent } from '@dh/db';
import { eq, sql } from 'drizzle-orm';
import { ConflictError, NotFoundError, ValidationError } from '../errors.ts';
import type { Mailer } from '../identity/messages.ts';
import { becomeSystem } from '../money/shared.ts';
import { consentCodeEmail } from '../notifications/messages.ts';
import { enqueue } from '../outbox/index.ts';
import type { ConsentDecision } from '../referrals/consent.ts';
import { consentKey } from '../referrals/shared.ts';
import { stopRows } from './shared.ts';

/*
 * The consent page of the person in an opportunity (rules 5.4 to 5.6). No account is necessary.
 * A decision needs a code from the email of the person, as for a referral (rule 21.5.8).
 */

const { opportunities, opportunityCandidates, users } = schema;

const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const MAX_CODES = 5;

/** Finds the opportunity of the link, and locks it. The transaction then has the `system` context. */
async function openConsent(tx: Tx, token: string) {
  // Row-level security shows only the row of this link.
  const [own] = await tx
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(eq(opportunities.consentKey, consentKey(token)));
  if (!own) throw new NotFoundError('This link does not operate.');
  await becomeSystem(tx);
  await tx
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(eq(opportunities.id, own.id))
    .for('update');
  const [row] = await tx
    .select({
      id: opportunities.id,
      authorId: opportunities.authorId,
      authorName: users.name,
      status: opportunities.status,
      hiddenAt: opportunities.hiddenAt,
      stoppedBy: opportunities.stoppedBy,
      title: opportunities.title,
      description: opportunities.description,
      endsAt: opportunities.endsAt,
      person: opportunityCandidates,
    })
    .from(opportunities)
    .innerJoin(users, eq(users.id, opportunities.authorId))
    .leftJoin(opportunityCandidates, eq(opportunityCandidates.opportunityId, opportunities.id))
    .where(eq(opportunities.id, own.id));
  if (!row) throw new NotFoundError('This link does not operate.');
  return row;
}
type ConsentRow = Awaited<ReturnType<typeof openConsent>>;

function decisionsOf(row: ConsentRow): ConsentDecision[] {
  if (row.status === 'public') return ['remove'];
  // The person can refuse an opportunity that a moderator hid, but cannot make it public.
  if (row.status !== 'waiting') return [];
  return row.hiddenAt || row.endsAt.getTime() <= Date.now() ? ['refuse'] : ['give', 'refuse'];
}

const toView = (row: ConsentRow) => ({
  status: row.status,
  title: row.title,
  description: row.description,
  authorName: row.authorName,
  /** The data goes away at the stop. */
  maskedEmail: row.person?.email.replace(/^(.).*@/, '$1***@') ?? '',
  consentRemoved: row.stoppedBy === 'candidate',
  endsAt: row.endsAt,
  actions: decisionsOf(row),
});
export type OpportunityConsentView = ReturnType<typeof toView>;

export const viewOpportunityConsent = (db: Db, token: string): Promise<OpportunityConsentView> =>
  withConsent(db, consentKey(token), async (tx) => toView(await openConsent(tx, token)));

const codeHash = (id: string, code: string) => contactData.hash(`opportunity-code:${id}:${code}`);

export async function requestOpportunityCode(
  db: Db,
  token: string,
  { mailer, appName }: { mailer: Mailer; appName: string },
): Promise<{ maskedEmail: string }> {
  const { row, address, code } = await withConsent(db, consentKey(token), async (tx) => {
    const found = await openConsent(tx, token);
    const { person } = found;
    if (!person || decisionsOf(found).length === 0) {
      throw new ConflictError('No decision is possible now.');
    }
    const isNewWindow = !person.codesUntil || person.codesUntil.getTime() <= Date.now();
    const codesSent = isNewWindow ? 1 : person.codesSent + 1;
    if (codesSent > MAX_CODES) {
      throw new ConflictError('You asked for too many codes. Try again tomorrow.');
    }
    const newCode = String(randomInt(1_000_000)).padStart(6, '0');
    await tx
      .update(opportunityCandidates)
      .set({
        codeHash: codeHash(found.id, newCode),
        codeExpiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
        codeAttempts: 0,
        codesSent,
        codesUntil: isNewWindow ? new Date(Date.now() + 86_400_000) : person.codesUntil,
      })
      .where(eq(opportunityCandidates.opportunityId, found.id));
    return { row: found, address: person.email, code: newCode };
  });
  await mailer.send(consentCodeEmail(appName, address, code));
  return { maskedEmail: toView(row).maskedEmail };
}

/** Counts each attempt. The row has a lock. */
async function useCode(tx: Tx, { id, person }: ConsentRow, code: string): Promise<boolean> {
  if (
    !person?.codeHash ||
    !person.codeExpiresAt ||
    person.codeAttempts >= MAX_ATTEMPTS ||
    person.codeExpiresAt.getTime() <= Date.now()
  ) {
    return false;
  }
  const isCorrect = timingSafeEqual(Buffer.from(person.codeHash), Buffer.from(codeHash(id, code)));
  await tx
    .update(opportunityCandidates)
    .set(
      isCorrect
        ? { codeExpiresAt: new Date() }
        : { codeAttempts: sql`${opportunityCandidates.codeAttempts} + 1` },
    )
    .where(eq(opportunityCandidates.opportunityId, id));
  return isCorrect;
}

export async function decideOpportunityConsent(
  db: Db,
  token: string,
  { code, decision }: { code: string; decision: ConsentDecision },
): Promise<OpportunityConsentView> {
  const view = await withConsent(db, consentKey(token), async (tx) => {
    const row = await openConsent(tx, token);
    if (!decisionsOf(row).includes(decision)) {
      throw new ConflictError('This decision is not possible now.');
    }
    // Do not throw here. The transaction must save the attempt.
    if (!(await useCode(tx, row, code))) return null;
    if (decision === 'give') {
      await tx
        .update(opportunities)
        .set({ status: 'public', consentedAt: new Date() })
        .where(eq(opportunities.id, row.id));
    } else {
      await stopRows(tx, eq(opportunities.id, row.id), 'candidate');
    }
    const topic = decision === 'give' ? 'opportunity.consented' : 'opportunity.stopped';
    await enqueue(tx, {
      topic,
      payload: { userId: row.authorId, opportunityId: row.id },
      idempotencyKey: `${topic}:${row.id}`,
    });
    return toView({
      ...row,
      status: decision === 'give' ? 'public' : 'stopped',
      stoppedBy: decision === 'give' ? null : 'candidate',
    });
  });
  if (!view) throw new ValidationError('The code is not correct, or it is too old.');
  return view;
}
