'use client';

import { Button, Dialog, DialogContent, Notice, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { FormProblem } from '@/components/reason-dialog';
import { apiMessage } from '@/lib/browser-api';
import { useForm } from '@/lib/use-form';

type FormDialogProps = {
  trigger: string;
  title: string;
  description: ReactNode;
  confirm: string;
  confirmPending: string;
  /** Without this text, the action opens a different page. */
  done?: string;
  children: ReactNode;
  onOpen?: () => void;
  /** Throw a `FormProblem` to show a message. Return `leaveTo()` to open a payment page. */
  action: (data: FormData) => Promise<unknown>;
};

/** A form with some fields in a dialog. */
export function FormDialog({ trigger, title, description, onOpen, ...content }: FormDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        aria-haspopup="dialog"
        onClick={() => {
          onOpen?.();
          setOpen(true);
        }}
      >
        {trigger}
      </Button>
      <DialogContent title={title} description={description}>
        <DialogForm {...content} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function DialogForm({
  confirm,
  confirmPending,
  done,
  children,
  action,
  onDone,
}: Omit<FormDialogProps, 'trigger' | 'title' | 'description' | 'onOpen'> & { onDone(): void }) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, formError, pending } = useForm({
    submit: async (data) => {
      let result: unknown;
      try {
        result = await action(data);
      } catch (error) {
        return error instanceof FormProblem ? error.message : apiMessage(error);
      }
      if (typeof result === 'function') return result as () => Promise<void>;
      if (!done) return;
      toast({ title: done });
      onDone();
      router.refresh();
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {children}
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Button type="submit" pending={pending}>
        {pending ? confirmPending : confirm}
      </Button>
    </form>
  );
}
