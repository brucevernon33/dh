import { type ActorIdentity, type Db, schema } from '@dh/db';
import { asc, eq } from 'drizzle-orm';
import { can } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { countries } = schema;

export type Country = typeof countries.$inferSelect;
export type CountryStatus = Country['status'];

/** The active countries. This is public data. */
export function listActiveCountries(db: Db): Promise<Country[]> {
  return db
    .select()
    .from(countries)
    .where(eq(countries.status, 'active'))
    .orderBy(asc(countries.name));
}

export function listCountries(db: Db, identity: ActorIdentity): Promise<Country[]> {
  return asAdmin(db, identity, 'countries.read', (tx, actor) =>
    tx
      .select()
      .from(countries)
      .where(inScope(actor, 'countries.read', countries.code))
      .orderBy(asc(countries.name)),
  );
}

export function updateCountry(
  db: Db,
  identity: ActorIdentity,
  input: { code: string; status: CountryStatus; reason: string },
  meta: RequestMeta,
): Promise<Country> {
  return asAdmin(db, identity, 'countries.update', async (tx, actor) => {
    const reason = checkReason(input.reason);
    if (!can(actor, 'countries.read', { countryCode: input.code })) throw new NotFoundError();
    if (!can(actor, 'countries.update', { countryCode: input.code })) throw new ForbiddenError();
    const [current] = await tx
      .select({ status: countries.status })
      .from(countries)
      .where(eq(countries.code, input.code))
      .for('update');
    if (!current) throw new NotFoundError();
    if (current.status === input.status) {
      throw new ConflictError(`The status of this country is already ${input.status}.`);
    }
    const [updated] = await tx
      .update(countries)
      .set({ status: input.status })
      .where(eq(countries.code, input.code))
      .returning();
    const auditId = await record(tx, {
      actorUserId: actor.userId,
      action: 'country.updated',
      targetType: 'country',
      targetId: input.code,
      countryCode: input.code,
      requestId: meta.requestId,
      metadata: { from: current.status, to: input.status, reason },
    });
    await enqueue(tx, {
      topic: 'country.updated',
      payload: { countryCode: input.code, status: input.status },
      idempotencyKey: `country.updated:${auditId}`,
    });
    return updated as Country;
  });
}
