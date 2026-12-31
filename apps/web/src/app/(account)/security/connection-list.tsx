'use client';

import type { Connection } from '@dh/api/client';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { api } from '@/lib/browser-api';
import { formatDate, scopeText } from '@/lib/text';

type ConnectionListProps = { connections: Connection[]; timeZone: string };

export function ConnectionList({ connections, timeZone }: ConnectionListProps) {
  if (connections.length === 0) {
    return <p className="text-muted">No application can act for you.</p>;
  }
  return (
    <ul>
      {connections.map(({ clientId, clientName, partnerName, scopes, createdAt }) => (
        <li
          key={clientId}
          className="flex flex-wrap items-start gap-x-4 gap-y-3 border-line border-b py-4 first:pt-0 last:border-0"
        >
          <div className="min-w-0 flex-1 basis-56">
            <p className="font-medium [overflow-wrap:anywhere]">
              {clientName} by {partnerName}
            </p>
            <p className="text-[0.9375rem] text-muted">
              Connected on {formatDate(createdAt, timeZone)}
            </p>
            <ul className="mt-1 list-disc pl-5 text-[0.9375rem] text-muted">
              {scopeText(scopes).map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <ConfirmDialog
            trigger="Remove"
            triggerLabel={`Remove ${clientName}`}
            triggerVariant="outline"
            title={`Remove ${clientName}`}
            description="The application loses access immediately. Your needs and referrals stay."
            confirm="Remove application"
            confirmPending="Removing…"
            danger
            done="The application has no access"
            action={() => api.connections.remove(clientId)}
          />
        </li>
      ))}
    </ul>
  );
}
