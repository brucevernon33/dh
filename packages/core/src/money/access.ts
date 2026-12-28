import { contactData, schema, type Tx } from '@dh/db';
import { eq, sql } from 'drizzle-orm';
import { NotFoundError, PlanRequiredError } from '../errors.ts';

/* The rules that other modules use: who can post and refer (rules 21.1.7 and 21.6). */

const { freeActions, users } = schema;

/** Keyed hashes. They stay when the account is deleted, and show no contact data. */
export async function freeActionKeys(tx: Tx, userId: string) {
  const [user] = await tx
    .select({
      email: users.email,
      phoneNumber: users.phoneNumber,
      isVerified: users.phoneNumberVerified,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) throw new NotFoundError();
  return {
    emailKey: contactData.hash(`free-action:email:${user.email.toLowerCase()}`),
    phoneKey:
      user.phoneNumber && user.isVerified
        ? contactData.hash(`free-action:phone:${user.phoneNumber}`)
        : null,
  };
}

export async function requirePlan(tx: Tx, userId: string): Promise<void> {
  const { rows } = await tx.execute<{ ok: boolean }>(sql`select app.has_plan(${userId}) as ok`);
  if (!rows[0]?.ok) throw new PlanRequiredError();
}

/** Uses the plan of the actor. Without a plan, it uses the free action for this need. */
export async function requirePublishRight(
  tx: Tx,
  userId: string,
  need: { id: string; organisationId: string | null },
): Promise<void> {
  const { rows } = await tx.execute<{ publish: boolean; free: boolean }>(
    sql`select app.can_publish(${need.id}) as publish, app.can_use_free_action(${need.id}) as free`,
  );
  if (rows[0]?.publish) return;
  if (!rows[0]?.free) throw new PlanRequiredError();
  // A unique constraint stops a second action of the person, phone number or organisation.
  const added = await tx
    .insert(freeActions)
    .values({
      userId,
      needId: need.id,
      organisationId: need.organisationId,
      ...(await freeActionKeys(tx, userId)),
    })
    .onConflictDoNothing()
    .returning({ userId: freeActions.userId });
  if (added.length === 0) throw new PlanRequiredError();
}
