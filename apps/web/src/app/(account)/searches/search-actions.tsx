'use client';

import type { SavedSearch } from '@dh/api/client';
import { Button, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';

export function SearchActions({ id, name, alerts }: Pick<SavedSearch, 'id' | 'name' | 'alerts'>) {
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const run = async (action: () => Promise<unknown>, title: string) => {
    setPending(true);
    try {
      await action();
      toast({ title });
      router.refresh();
    } catch (error) {
      toast({ title: 'Nothing changed', description: apiMessage(error), tone: 'danger' });
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        aria-label={`${alerts ? 'Stop' : 'Send'} emails for ${name}`}
        onClick={() =>
          run(
            () => api.searches.setAlerts(id, !alerts),
            alerts ? 'The emails stop' : 'The emails start',
          )
        }
      >
        {alerts ? 'Stop emails' : 'Send emails'}
      </Button>
      <Button
        variant="quiet"
        size="sm"
        disabled={pending}
        aria-label={`Remove ${name}`}
        onClick={() => run(() => api.searches.remove(id), 'Search removed')}
      >
        Remove
      </Button>
    </div>
  );
}
