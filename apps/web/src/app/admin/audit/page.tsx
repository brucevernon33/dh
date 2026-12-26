import { AUDIT_ACTIONS, type AuditEvent } from '@dh/api/client';
import {
  Button,
  EmptyState,
  Field,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { hrefWith, one, Pager } from '@/components/pager';
import { serverApi } from '@/lib/api';
import { auditNames, formatTime } from '@/lib/text';

export const metadata: Metadata = { title: 'Audit log' };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function details(event: AuditEvent): [string, string][] {
  const words = (key: string) =>
    key
      .replace(/([A-Z])/g, ' $1')
      .replaceAll('_', ' ')
      .toLowerCase();
  return Object.entries(event.metadata)
    .filter(([, value]) => value !== null)
    .map(([key, value]) => [words(key), String(value)]);
}

export default async function AuditPage({ searchParams }: PageProps<'/admin/audit'>) {
  const { refusal } = await adminGate('audit.read');
  if (refusal) return refusal;

  const params = await searchParams;
  const action = AUDIT_ACTIONS.find((item) => item === one(params.action));
  const actorText = one(params.actor);
  const actor = actorText && UUID.test(actorText) ? actorText : undefined;
  const cursor = one(params.cursor);
  const { data: events, nextCursor } = await (await serverApi()).admin.audit.list({
    action,
    actor,
    cursor,
  });
  const actorName = actor
    ? (events.find((event) => event.actorUserId === actor)?.actorName ?? 'one person')
    : null;
  const filtered = Boolean(action || actor);

  return (
    <>
      <AdminHead title="Audit log" intro="Nobody can change or delete these records." />
      <form action="/admin/audit" className="mb-4 flex flex-wrap items-end gap-3">
        {actor ? <input type="hidden" name="actor" value={actor} /> : null}
        <Field label="Action" className="min-w-0 flex-1 basis-60 sm:max-w-80">
          <Select name="action" defaultValue={action ?? ''}>
            <option value="">All actions</option>
            {AUDIT_ACTIONS.map((item) => (
              <option key={item} value={item}>
                {auditNames[item]}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="outline" className="min-h-12">
          Filter
        </Button>
        {actorName ? (
          <p className="flex min-h-12 items-center gap-3 text-muted">
            Only actions of {actorName}
            <Link href={hrefWith('/admin/audit', { action })} className="py-2.5 text-link">
              Show all people
            </Link>
          </p>
        ) : null}
      </form>

      <DataPanel>
        {events.length === 0 ? (
          <EmptyState
            title={filtered ? 'No records match' : 'No records yet'}
            action={
              filtered ? (
                <Button asChild variant="outline">
                  <Link href="/admin/audit">Show all records</Link>
                </Button>
              ) : undefined
            }
          >
            <p>Sign-ups, role changes and suspensions make records here.</p>
          </EmptyState>
        ) : (
          <Table label="Audit records">
            <TableHead>
              <TableRow>
                <TableHeader>Time (UTC)</TableHeader>
                <TableHeader>Person</TableHeader>
                <TableHeader>Action</TableHeader>
                <TableHeader>Country</TableHeader>
                <TableHeader>Details</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {events.map((event) => {
                const name = event.actorName ?? 'A user outside your scope';
                return (
                  <TableRow key={event.id} className="align-top">
                    <TableCell
                      label="Time (UTC)"
                      className="whitespace-nowrap align-top min-[900px]:py-3"
                    >
                      <time dateTime={event.occurredAt}>{formatTime(event.occurredAt)}</time>
                    </TableCell>
                    <TableCell label="Person" className="align-top min-[900px]:py-3">
                      {event.actorType === 'candidate' ? (
                        'A referred person'
                      ) : event.actorType === 'system' || !event.actorUserId ? (
                        'System'
                      ) : (
                        <Link
                          href={hrefWith('/admin/audit', { action, actor: event.actorUserId })}
                          aria-label={`Show only actions of ${name}`}
                          className="-my-2.5 inline-flex min-h-11 items-center justify-self-start text-link"
                        >
                          {name}
                        </Link>
                      )}
                    </TableCell>
                    <TableCell label="Action" className="align-top font-medium min-[900px]:py-3">
                      {auditNames[event.action]}
                    </TableCell>
                    <TableCell label="Country" className="align-top min-[900px]:py-3">
                      {event.countryCode ?? 'All'}
                    </TableCell>
                    <TableCell label="Details" className="align-top min-[900px]:py-3">
                      <span className="block max-w-[42ch]">
                        {details(event).map(([key, value]) => (
                          <span key={key} className="block [overflow-wrap:anywhere]">
                            <span className="text-muted">{key}:</span> {value}
                          </span>
                        ))}
                        {event.targetType === 'country' ? null : (
                          <span className="block break-all text-muted text-sm">
                            {event.targetType} {event.targetId}
                          </span>
                        )}
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DataPanel>
      <Pager path="/admin/audit" query={{ action, actor, cursor }} nextCursor={nextCursor} />
    </>
  );
}
