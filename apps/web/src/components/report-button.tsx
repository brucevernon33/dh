'use client';

import type { ItemType, ReportReason } from '@dh/api/client';
import { Button, Dialog, DialogContent, Field, Notice, Select, Textarea, useToast } from '@dh/ui';
import { useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';
import { reportReasonNames } from '@/lib/text';
import { text, useForm } from '@/lib/use-form';

type Target = { type: ItemType; id: string };

/** A person reports a public item. A moderator then examines it. */
export function ReportButton({ type, id, name }: Target & { name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        variant="quiet"
        size="sm"
        aria-label={`Report ${name}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Report
      </Button>
      <DialogContent
        title={`Report ${name}`}
        description="A moderator examines it. The author does not see who sent the report."
      >
        <ReportForm type={type} id={id} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ReportForm({ type, id, onDone }: Target & { onDone: () => void }) {
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      reportReason: text(data, 'reportReason') ? undefined : 'Select a reason.',
    }),
    submit: async (data) => {
      try {
        await api.reports.create({
          type,
          id,
          reason: text(data, 'reportReason') as ReportReason,
          details: text(data, 'details') || null,
        });
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: 'A moderator will examine your report' });
      onDone();
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Reason" error={errors.reportReason}>
        <Select name="reportReason" defaultValue="">
          <option value="" disabled>
            Select a reason
          </option>
          {Object.entries(reportReasonNames).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Details (optional)" hint="Do not write an email address or a phone number.">
        <Textarea name="details" maxLength={1000} />
      </Field>
      <Button type="submit" pending={pending}>
        {pending ? 'Sending…' : 'Send report'}
      </Button>
    </form>
  );
}
