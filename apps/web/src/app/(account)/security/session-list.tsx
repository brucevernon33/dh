'use client';

import type { SessionSummary } from '@dh/api/client';
import { Badge, Button, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';
import { deviceName, formatTime, strengthNames } from '@/lib/text';

type SessionListProps = { sessions: SessionSummary[]; timeZone: string };

export function SessionList({ sessions, timeZone }: SessionListProps) {
  const router = useRouter();
  const toast = useToast();
  const [ending, setEnding] = useState<string | null>(null);

  const end = async (session: SessionSummary) => {
    setEnding(session.id);
    try {
      await api.sessions.revoke(session.id);
      toast({ title: 'Session ended', description: deviceName(session.userAgent) });
      router.refresh();
    } catch (error) {
      toast({ title: 'The session did not end', description: apiMessage(error), tone: 'danger' });
    } finally {
      setEnding(null);
    }
  };

  return (
    <ul>
      {sessions.map((session) => {
        const device = deviceName(session.userAgent);
        return (
          <li
            key={session.id}
            className="flex min-h-15 items-center gap-4 border-line border-b py-3 first:pt-0 last:border-0"
          >
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
                {device}
                {session.current ? <Badge tone="ok">This device</Badge> : null}
              </p>
              <p className="text-[0.9375rem] text-muted">
                {strengthNames[session.authStrength]}, started{' '}
                {formatTime(session.createdAt, timeZone)}
                {session.ipAddress ? `, from ${session.ipAddress}` : ''}
              </p>
            </div>
            {session.current ? null : (
              <Button
                variant="outline"
                size="sm"
                aria-label={`End session on ${device}`}
                pending={ending === session.id}
                onClick={() => end(session)}
              >
                {ending === session.id ? 'Ending…' : 'End'}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
