import { type Actor, type ActorIdentity, type Db, type Tx, withActor } from '@dh/db';
import { inArray, type SQL, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { type Permission, requireStrongFactor, scopeOf } from '../access/index.ts';
import { containsContactData } from '../audit/index.ts';
import { ForbiddenError, ValidationError } from '../errors.ts';

/**
 * Opens the transaction for an administrator action.
 * The actor needs a strong factor, and the permission in one country or more.
 */
export function asAdmin<T>(
  db: Db,
  identity: ActorIdentity,
  permission: Permission,
  fn: (tx: Tx, actor: Actor) => Promise<T>,
): Promise<T> {
  return withActor(db, identity, async (tx, actor) => {
    requireStrongFactor(actor);
    if (scopeOf(actor, permission).length === 0) throw new ForbiddenError();
    return fn(tx, actor);
  });
}

/**
 * The filter for one permission. Row-level security gives the countries of all roles together.
 * Thus, a person who is `admin` in one country and `moderator` in a second needs this filter too.
 */
export function inScope(actor: Actor, permission: Permission, column: PgColumn): SQL | undefined {
  const scope = scopeOf(actor, permission);
  if (scope === 'global') return undefined;
  return scope.length > 0 ? inArray(column, scope) : sql`false`;
}

export function checkReason(reason: string): string {
  const text = reason.trim();
  if (text.length < 5 || text.length > 500) {
    throw new ValidationError('The reason must have 5 to 500 characters.');
  }
  if (containsContactData(text)) {
    throw new ValidationError('The reason must not contain an email address or a phone number.');
  }
  return text;
}
