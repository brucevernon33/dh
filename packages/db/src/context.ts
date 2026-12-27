import { sql } from 'drizzle-orm';
import type { Db, Tx } from './client.ts';
import type { authStrength, platformRole } from './schema.ts';

export type AuthStrength = (typeof authStrength.enumValues)[number];
export type PlatformRole = (typeof platformRole.enumValues)[number];

/** The person who does an action. The server reads both values from the session. */
export type ActorIdentity = {
  userId: string;
  authStrength: AuthStrength;
  /** The partner that acts for the person. Row-level security then shows less (rule 10.8). */
  partnerId?: string;
};

export type ActorRole = { id: string; role: PlatformRole; countryCode: string | null };

/** An actor with the roles that the database gives. Only `withActor` makes this value. */
export type Actor = ActorIdentity & { readonly roles: readonly ActorRole[] };

/** The user does not exist, or the user is suspended or deleted. */
export class ActorNotActiveError extends Error {
  override readonly name = 'ActorNotActiveError';
  constructor() {
    super('The user is not active.');
  }
}

/**
 * Opens a transaction for one actor. PostgreSQL calculates the scope from `role_assignments`.
 * All settings are local to the transaction. Thus, they cannot stay on a pooled connection.
 */
export function withActor<T>(
  db: Db,
  identity: ActorIdentity,
  fn: (tx: Tx, actor: Actor) => Promise<T>,
): Promise<T> {
  return db.transaction(async (transaction) => {
    const tx = transaction as Tx;
    await tx.execute(sql`select set_config('app.partner_id', ${identity.partnerId ?? ''}, true)`);
    const actor = await loadActor(tx, identity);
    return fn(tx, actor);
  });
}

/**
 * Reads the roles again in the same transaction.
 * Use it after a lock, because the roles can change while the transaction waits.
 */
export async function loadActor(tx: Tx, identity: ActorIdentity): Promise<Actor> {
  const strong = identity.authStrength !== 'password';
  const result = await tx.execute<{ actor: { active: boolean; roles: ActorRole[] } }>(
    sql`select app.begin_actor(${identity.userId}::uuid, ${strong}) as actor`,
  );
  const loaded = result.rows[0]?.actor;
  if (!loaded?.active) throw new ActorNotActiveError();
  return {
    userId: identity.userId,
    authStrength: identity.authStrength,
    ...(identity.partnerId && { partnerId: identity.partnerId }),
    roles: loaded.roles,
  };
}

/**
 * Opens a transaction for a referred person without an account.
 * The key is the keyed hash of the token in the consent link. It gives access to one referral.
 */
export function withConsent<T>(db: Db, consentKey: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (transaction) => {
    await transaction.execute(sql`select app.begin_consent(${consentKey})`);
    return fn(transaction as Tx);
  });
}

/**
 * Opens a transaction without an actor.
 * - `identity`: sessions and sign-in data. Only `packages/core/identity` must use it.
 * - `system`: the worker and the bootstrap command.
 */
export function withContext<T>(
  db: Db,
  context: 'identity' | 'system',
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (transaction) => {
    await transaction.execute(sql`select app.begin_context(${context})`);
    return fn(transaction as Tx);
  });
}
