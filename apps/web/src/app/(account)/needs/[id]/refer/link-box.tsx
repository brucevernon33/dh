'use client';

import { Button, Field, Input, Notice, useToast } from '@dh/ui';
import { useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';

export function LinkBox({ needId }: { needId: string }) {
  const toast = useToast();
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const show = async () => {
    setPending(true);
    setError(null);
    try {
      const { data } = await api.needs.link(needId);
      setLink(new URL(`/r/${data.code}`, window.location.origin).href);
    } catch (problem) {
      setError(apiMessage(problem));
    } finally {
      setPending(false);
    }
  };
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast({ title: 'Link copied' });
    } catch {
      toast({ title: 'Select the link and copy it', tone: 'danger' });
    }
  };

  if (link) {
    return (
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Your link" className="min-w-0 flex-1 basis-64">
          <Input readOnly value={link} onFocus={(event) => event.target.select()} />
        </Field>
        <Button variant="outline" className="min-h-12" onClick={copy}>
          Copy link
        </Button>
      </div>
    );
  }
  return (
    <div className="grid justify-items-start gap-4">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button variant="outline" pending={pending} onClick={show}>
        {pending ? 'Getting the link…' : 'Show my link'}
      </Button>
    </div>
  );
}
