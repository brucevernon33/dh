'use client';

import { Button, useToast } from '@dh/ui';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ReasonDialog } from '@/components/reason-dialog';
import { api, apiMessage } from '@/lib/browser-api';

export function ExportButton() {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const download = async () => {
    setPending(true);
    try {
      const { data } = await api.privacy.exportData();
      const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'your-data.json';
      link.click();
      URL.revokeObjectURL(url);
      toast({ title: 'The file is ready' });
    } catch (error) {
      toast({ title: 'There is no file', description: apiMessage(error), tone: 'danger' });
    } finally {
      setPending(false);
    }
  };
  return (
    <Button variant="outline" pending={pending} onClick={download}>
      {pending ? 'Preparing…' : 'Download file'}
    </Button>
  );
}

export function CorrectAction() {
  return (
    <ReasonDialog
      trigger="Ask for a correction"
      triggerLabel="Ask for a correction of your data"
      title="Ask for a correction"
      description="An administrator reads your request and changes the data."
      label="What is not correct?"
      hint="Do not write an email address or a phone number."
      confirm="Send request"
      confirmPending="Sending…"
      done="An administrator will examine your request"
      action={(details) => api.privacy.request({ kind: 'correct', details })}
    />
  );
}

export function DeleteAction() {
  return (
    <ConfirmDialog
      trigger="Delete account"
      triggerVariant="danger"
      title="Delete your account"
      description="An administrator examines the request. After that you cannot sign in, and the platform erases your data."
      statement="I know that I cannot get my account back."
      confirm="Ask for deletion"
      confirmPending="Sending…"
      danger
      done="An administrator will examine your request"
      action={() => api.privacy.request({ kind: 'delete' })}
    />
  );
}
