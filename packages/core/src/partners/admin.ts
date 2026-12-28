import { type Actor, type ActorIdentity, type Db, schema, type Tx } from '@dh/db';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import { can } from '../access/index.ts';
import { asAdmin, checkReason, inScope } from '../admin/shared.ts';
import { type AuditAction, type AuditMetadata, record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid, uuidv7 } from '../uuid.ts';

/*
 * The actions of an administrator for partners (rules 10.7 and 10.10). An owner who is also an
 * administrator cannot decide about their own partner. Row-level security has the same rule.
 */

const { partnerClients, partnerShares, partners, users } = schema;
type PartnerStatus = (typeof schema.partnerStatus.enumValues)[number];

export function listForAdmin(
  db: Db,
  identity: ActorIdentity,
  input: PageInput & { status?: PartnerStatus | undefined },
) {
  return asAdmin(db, identity, 'partners.manage', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const page = toPage(
      await tx
        .select({
          id: partners.id,
          name: partners.name,
          website: partners.website,
          countryCode: partners.countryCode,
          mode: partners.mode,
          status: partners.status,
          decision: partners.decision,
          ownerId: partners.ownerId,
          ownerName: users.name,
          createdAt: partners.createdAt,
        })
        .from(partners)
        .leftJoin(users, eq(users.id, partners.ownerId))
        .where(
          and(
            inScope(actor, 'partners.manage', partners.countryCode),
            input.status ? eq(partners.status, input.status) : undefined,
            before ? lt(partners.id, before) : undefined,
          ),
        )
        .orderBy(desc(partners.id))
        .limit(limit + 1),
      limit,
    );
    const ids = page.items.map(({ id }) => id);
    if (ids.length === 0) return { items: [] };
    const clients = await tx
      .select({
        id: partnerClients.id,
        partnerId: partnerClients.partnerId,
        name: partnerClients.name,
        redirectUris: partnerClients.redirectUris,
        scopes: partnerClients.scopes,
        hasSecret: partnerClients.hasSecret,
        status: partnerClients.status,
        createdAt: partnerClients.createdAt,
      })
      .from(partnerClients)
      .where(inArray(partnerClients.partnerId, ids))
      .orderBy(desc(partnerClients.id));
    const shares = await tx
      .select({
        id: partnerShares.id,
        partnerId: partnerShares.partnerId,
        shareBps: partnerShares.shareBps,
        status: partnerShares.status,
        reason: partnerShares.reason,
        proposedBy: partnerShares.proposedBy,
        createdAt: partnerShares.createdAt,
      })
      .from(partnerShares)
      .where(inArray(partnerShares.partnerId, ids))
      .orderBy(desc(partnerShares.approvedAt), desc(partnerShares.id));
    return {
      ...page,
      items: page.items.map(({ ownerId, ...partner }) => ({
        ...partner,
        canDecide: ownerId !== actor.userId,
        clients: clients
          .filter(({ partnerId }) => partnerId === partner.id)
          .map(({ partnerId: _, ...client }) => client),
        shareBps:
          shares.find((row) => row.partnerId === partner.id && row.status === 'approved')
            ?.shareBps ?? 0,
        proposals: shares
          .filter((row) => row.partnerId === partner.id && row.status === 'proposed')
          .map(({ id, shareBps, reason, proposedBy, createdAt }) => ({
            id,
            shareBps,
            reason,
            createdAt,
            canApprove: proposedBy !== actor.userId && ownerId !== actor.userId,
          })),
      })),
    };
  });
}

async function readPartner(tx: Tx, actor: Actor, id: string) {
  const [partner] = isUuid(id) ? await tx.select().from(partners).where(eq(partners.id, id)) : [];
  if (!partner || !can(actor, 'partners.manage', partner)) throw new NotFoundError();
  if (partner.ownerId === actor.userId) {
    throw new ForbiddenError('A different administrator must decide about your partner.');
  }
  return partner;
}
type Partner = Awaited<ReturnType<typeof readPartner>>;

/** Saves the audit event, and tells the owner. */
async function save<Action extends AuditAction>(
  tx: Tx,
  actor: Actor,
  action: Action,
  partner: Partner,
  meta: RequestMeta,
  metadata: AuditMetadata<Action>,
  tellOwner = true,
): Promise<void> {
  const auditId = await record<Action>(tx, {
    actorUserId: actor.userId,
    action,
    targetType: 'partner',
    targetId: partner.id,
    countryCode: partner.countryCode,
    requestId: meta.requestId,
    metadata,
  });
  if (!tellOwner) return;
  await enqueue(tx, {
    topic: 'partner.resolved',
    payload: { userId: partner.ownerId, partnerId: partner.id },
    idempotencyKey: `partner.resolved:${auditId}`,
  });
}

export type DecideInput = { id: string; decision: 'approve' | 'stop'; reason: string };

/** Starts or stops a partner. A stop operates immediately for all its applications. */
export function decidePartner(
  db: Db,
  identity: ActorIdentity,
  { id, decision, ...input }: DecideInput,
  meta: RequestMeta,
): Promise<{ id: string }> {
  return asAdmin(db, identity, 'partners.manage', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const partner = await readPartner(tx, actor, id);
    const status = decision === 'approve' ? 'active' : 'stopped';
    const changed = await tx
      .update(partners)
      .set({ status, decision: reason, decidedBy: actor.userId, decidedAt: new Date() })
      .where(
        and(
          eq(partners.id, id),
          inArray(
            partners.status,
            decision === 'approve' ? ['waiting', 'stopped'] : ['waiting', 'active'],
          ),
        ),
      )
      .returning({ id: partners.id });
    if (changed.length === 0) throw new ConflictError('The partner has this state already.');
    const action = decision === 'approve' ? 'partner.approved' : 'partner.stopped';
    await save(tx, actor, action, partner, meta, { reason });
    return { id };
  });
}

/** Approves or stops an application. A stopped application cannot start again. */
export function decideClient(
  db: Db,
  identity: ActorIdentity,
  { id, decision }: { id: string; decision: 'approve' | 'stop' },
  meta: RequestMeta,
): Promise<{ id: string }> {
  return asAdmin(db, identity, 'partners.manage', async (tx, actor) => {
    const [client] = isUuid(id)
      ? await tx.select().from(partnerClients).where(eq(partnerClients.id, id))
      : [];
    if (!client) throw new NotFoundError();
    const partner = await readPartner(tx, actor, client.partnerId);
    if (decision === 'approve' && partner.status !== 'active') {
      throw new ConflictError('Approve the partner first.');
    }
    const changed = await tx
      .update(partnerClients)
      .set({
        status: decision === 'approve' ? 'active' : 'stopped',
        decidedBy: actor.userId,
        decidedAt: new Date(),
      })
      .where(
        and(
          eq(partnerClients.id, id),
          inArray(
            partnerClients.status,
            decision === 'approve' ? ['waiting'] : ['waiting', 'active'],
          ),
        ),
      )
      .returning({ id: partnerClients.id });
    if (changed.length === 0) throw new ConflictError('The state of this application changed.');
    const action = decision === 'approve' ? 'partner.client_approved' : 'partner.client_stopped';
    await save(tx, actor, action, partner, meta, {});
    return { id };
  });
}

/** The share is a part of the platform commission. The referrer pays nothing (rule 10.10). */
export function proposeShare(
  db: Db,
  identity: ActorIdentity,
  input: { partnerId: string; shareBps: number; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  return asAdmin(db, identity, 'partners.manage', async (tx, actor) => {
    const { shareBps } = input;
    const reason = checkReason(input.reason);
    if (!Number.isInteger(shareBps) || shareBps < 0 || shareBps > 10_000) {
      throw new ValidationError('The share must be 0% to 100% of the commission.');
    }
    const partner = await readPartner(tx, actor, input.partnerId);
    const id = uuidv7();
    await tx
      .insert(partnerShares)
      .values({ id, partnerId: partner.id, shareBps, reason, proposedBy: actor.userId });
    await save(tx, actor, 'partner.share_proposed', partner, meta, { shareBps, reason }, false);
    return { id };
  });
}

async function readShare(tx: Tx, actor: Actor, id: string) {
  const [share] = isUuid(id)
    ? await tx.select().from(partnerShares).where(eq(partnerShares.id, id))
    : [];
  if (!share) throw new NotFoundError();
  const partner = await readPartner(tx, actor, share.partnerId);
  if (share.status !== 'proposed') throw new ConflictError('This share is not a proposal.');
  return { share, partner };
}
async function setShare(
  tx: Tx,
  id: string,
  values: Partial<typeof partnerShares.$inferInsert>,
): Promise<void> {
  const changed = await tx
    .update(partnerShares)
    .set(values)
    .where(and(eq(partnerShares.id, id), eq(partnerShares.status, 'proposed')))
    .returning({ id: partnerShares.id });
  if (changed.length === 0) throw new ConflictError('The state of this share changed.');
}

/** Only new payments get the new share. */
export function approveShare(
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
): Promise<{ id: string }> {
  return asAdmin(db, identity, 'partners.manage', async (tx, actor) => {
    const { share, partner } = await readShare(tx, actor, id);
    if (share.proposedBy === actor.userId) {
      throw new ForbiddenError('A second person must approve this share.');
    }
    await setShare(tx, id, {
      status: 'approved',
      approvedBy: actor.userId,
      approvedAt: new Date(),
    });
    await save(tx, actor, 'partner.share_approved', partner, meta, { shareBps: share.shareBps });
    return { id };
  });
}

export function cancelShare(
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
): Promise<{ id: string }> {
  return asAdmin(db, identity, 'partners.manage', async (tx, actor) => {
    const { partner } = await readShare(tx, actor, id);
    await setShare(tx, id, { status: 'cancelled' });
    await save(tx, actor, 'partner.share_cancelled', partner, meta, {}, false);
    return { id };
  });
}
