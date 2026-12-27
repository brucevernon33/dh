import { randomInt, timingSafeEqual } from 'node:crypto';
import { contactData, type Db, schema, type Tx, withConsent } from '@dh/db';
import { eq, sql } from 'drizzle-orm';
import { ConflictError, NotFoundError, ValidationError } from '../errors.ts';
import type { Mailer } from '../identity/messages.ts';
import type { RequestMeta } from '../meta.ts';
import { consentCodeEmail } from '../notifications/messages.ts';
import {
  changeRow,
  consentKey,
  consentRemoval,
  DECISION_DAYS,
  inDays,
  isActive,
  isLate,
  lockReferral,
  saveEvent,
} from './shared.ts';

/*
 * The consent page of a referred person. No account is necessary (rule 21.1.5).
 * The link shows the need. A decision needs a code from the email of the person (rule 21.5.8).
 */

const { consentCodes, needs, referralCandidates, referrals } = schema;

export type ConsentDecision = 'give' | 'refuse' | 'remove';

const CODE_MINUTES = 10;
/** Test data sends no email. Thus, the code is always the same (rule 10.17). */
const TEST_CODE = '000000';
const MAX_ATTEMPTS = 5;
const MAX_CODES = 5;

async function readConsent(tx: Tx, token: string) {
  const [row] = await tx
    .select({
      id: referrals.id,
      status: referrals.status,
      countryCode: referrals.countryCode,
      expiresAt: referrals.expiresAt,
      consentRemovedAt: referrals.consentRemovedAt,
      email: referralCandidates.email,
      phoneNumber: referralCandidates.phoneNumber,
      referrerName: sql<string>`app.referrer_name(${referrals.id})`,
      title: needs.title,
      isTest: sql<boolean>`${needs.testPartnerId} is not null`,
      description: needs.description,
      requesterName: sql<string>`app.requester_name(${referrals.needId})`,
    })
    .from(referrals)
    .innerJoin(needs, eq(needs.id, referrals.needId))
    .innerJoin(referralCandidates, eq(referralCandidates.referralId, referrals.id))
    .where(eq(referrals.consentKey, consentKey(token)));
  if (!row) throw new NotFoundError('This link does not operate.');
  return row;
}
type ConsentRow = Awaited<ReturnType<typeof readConsent>>;

function decisionsOf(row: ConsentRow): ConsentDecision[] {
  if (row.status === 'sent') return isLate(row) ? [] : ['give', 'refuse'];
  const hasConsent = isActive(row.status) || row.status === 'successful';
  return hasConsent && row.consentRemovedAt === null ? ['remove'] : [];
}

/** A different person can open the link. Thus, the view does not show the candidate data. */
const toView = (row: ConsentRow) => ({
  status: row.status,
  need: { title: row.title, description: row.description, requesterName: row.requesterName },
  referrerName: row.referrerName,
  maskedEmail: row.email.replace(/^(.).*@/, '$1***@'),
  sharesPhone: row.phoneNumber !== null,
  consentRemoved: row.consentRemovedAt !== null,
  expiresAt: row.expiresAt,
  actions: decisionsOf(row),
});
export type ConsentView = ReturnType<typeof toView>;

export const viewConsent = (db: Db, token: string): Promise<ConsentView> =>
  withConsent(db, consentKey(token), async (tx) => toView(await readConsent(tx, token)));

const codeHash = (referralId: string, code: string) =>
  contactData.hash(`consent-code:${referralId}:${code}`);

/** Sends a code to the email address that the referrer gave. */
export async function requestConsentCode(
  db: Db,
  token: string,
  { mailer, appName }: { mailer: Mailer; appName: string },
): Promise<{ maskedEmail: string }> {
  const { row, code } = await withConsent(db, consentKey(token), async (tx) => {
    const found = await readConsent(tx, token);
    const code = found.isTest ? TEST_CODE : String(randomInt(1_000_000)).padStart(6, '0');
    if (decisionsOf(found).length === 0) throw new ConflictError('No decision is possible now.');
    const values = {
      codeHash: codeHash(found.id, code),
      expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
    };
    const isNewWindow = sql`${consentCodes.windowEndsAt} <= now()`;
    const windowEndsAt = inDays(1);
    const [saved] = await tx
      .insert(consentCodes)
      .values({ ...values, referralId: found.id, windowEndsAt })
      .onConflictDoUpdate({
        target: consentCodes.referralId,
        set: {
          ...values,
          attempts: 0,
          sentCount: sql`case when ${isNewWindow} then 1 else ${consentCodes.sentCount} + 1 end`,
          windowEndsAt: sql`case when ${isNewWindow} then ${windowEndsAt.toISOString()}::timestamptz
            else ${consentCodes.windowEndsAt} end`,
        },
      })
      .returning({ sentCount: consentCodes.sentCount });
    // The error removes the new code. The last code stays valid.
    if (!saved || saved.sentCount > MAX_CODES) {
      throw new ConflictError('You asked for too many codes. Try again tomorrow.');
    }
    return { row: found, code };
  });
  if (!row.isTest) await mailer.send(consentCodeEmail(appName, row.email, code));
  return { maskedEmail: toView(row).maskedEmail };
}

/** Counts each attempt. Returns `true` one time for a correct code. */
async function useCode(tx: Tx, referralId: string, code: string): Promise<boolean> {
  const [saved] = await tx
    .select()
    .from(consentCodes)
    .where(eq(consentCodes.referralId, referralId))
    .for('update');
  if (!saved || saved.attempts >= MAX_ATTEMPTS || saved.expiresAt.getTime() <= Date.now()) {
    return false;
  }
  const isCorrect = timingSafeEqual(
    Buffer.from(saved.codeHash),
    Buffer.from(codeHash(referralId, code)),
  );
  await tx
    .update(consentCodes)
    .set(isCorrect ? { expiresAt: new Date() } : { attempts: saved.attempts + 1 })
    .where(eq(consentCodes.referralId, referralId));
  return isCorrect;
}

export async function decideConsent(
  db: Db,
  token: string,
  { code, decision }: { code: string; decision: ConsentDecision },
  meta: RequestMeta,
): Promise<ConsentView> {
  const view = await withConsent(db, consentKey(token), async (tx) => {
    const { id } = await readConsent(tx, token);
    await lockReferral(tx, id);
    const row = await readConsent(tx, token);
    if (!decisionsOf(row).includes(decision)) {
      throw new ConflictError('This decision is not possible now.');
    }
    // Do not throw here. The transaction must save the attempt.
    if (!(await useCode(tx, id, code))) return null;

    if (decision === 'give') {
      const expiresAt = inDays(DECISION_DAYS);
      await changeRow(tx, row, { status: 'consented', consentedAt: new Date(), expiresAt });
      await saveEvent(tx, 'referral.consented', row, 'candidate', meta);
    } else if (decision === 'refuse') {
      await changeRow(tx, row, { status: 'rejected', closedBy: 'candidate' });
      await saveEvent(tx, 'referral.rejected', row, 'candidate', meta);
    } else {
      await changeRow(tx, row, consentRemoval(row.status));
      await saveEvent(tx, 'referral.consent_removed', row, 'candidate', meta);
    }
    return toView(await readConsent(tx, token));
  });
  if (!view) throw new ValidationError('The code is not correct, or it is too old.');
  return view;
}
