import { type ActorIdentity, type Db, schema } from '@dh/db';
import { and, desc, eq, lt } from 'drizzle-orm';
import type { AuditAction } from '../audit/index.ts';
import { ValidationError } from '../errors.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid } from '../uuid.ts';
import { asAdmin, inScope } from './shared.ts';

const { auditEvents, users } = schema;

export type ListAuditInput = PageInput & {
  action?: AuditAction | undefined;
  actor?: string | undefined;
};
export type AuditLogEntry = Omit<typeof auditEvents.$inferSelect, 'createdAt' | 'action'> & {
  action: AuditAction;
  actorName: string | null;
};

export function listAudit(
  db: Db,
  identity: ActorIdentity,
  input: ListAuditInput,
): Promise<Page<AuditLogEntry>> {
  return asAdmin(db, identity, 'audit.read', async (tx, actor) => {
    if (input.actor !== undefined && !isUuid(input.actor)) {
      throw new ValidationError('The actor must be a user id.');
    }
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: auditEvents.id,
        occurredAt: auditEvents.occurredAt,
        actorType: auditEvents.actorType,
        actorUserId: auditEvents.actorUserId,
        actorName: users.name,
        action: auditEvents.action,
        targetType: auditEvents.targetType,
        targetId: auditEvents.targetId,
        countryCode: auditEvents.countryCode,
        requestId: auditEvents.requestId,
        metadata: auditEvents.metadata,
      })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorUserId))
      .where(
        and(
          inScope(actor, 'audit.read', auditEvents.countryCode),
          input.action ? eq(auditEvents.action, input.action) : undefined,
          input.actor ? eq(auditEvents.actorUserId, input.actor) : undefined,
          before ? lt(auditEvents.id, before) : undefined,
        ),
      )
      .orderBy(desc(auditEvents.id))
      .limit(limit + 1);
    return toPage(
      rows.map((row) => ({ ...row, action: row.action as AuditAction })),
      limit,
    );
  });
}
