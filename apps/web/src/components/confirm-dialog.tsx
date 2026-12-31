'use client';

import {
  Button,
  type ButtonProps,
  Checkbox,
  Dialog,
  DialogContent,
  Notice,
  useToast,
} from '@dh/ui';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { apiMessage } from '@/lib/browser-api';
import { useForm } from '@/lib/use-form';

type ConfirmDialogProps = {
  trigger: string;
  /** The full name of the button, if a list has the same button for each item. */
  triggerLabel?: string;
  triggerVariant?: ButtonProps['variant'];
  title: string;
  description: ReactNode;
  /** A statement that the person must select, for example the acceptance of the terms. */
  statement?: string;
  confirm: string;
  confirmPending: string;
  danger?: boolean;
  done: string;
  action: () => Promise<unknown>;
};

/** Explains the result of an action before it occurs. */
export function ConfirmDialog({
  trigger,
  triggerLabel,
  triggerVariant = 'primary',
  ...content
}: ConfirmDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        variant={triggerVariant}
        aria-haspopup="dialog"
        aria-label={triggerLabel}
        onClick={() => setOpen(true)}
      >
        {trigger}
      </Button>
      <DialogContent title={content.title} description={content.description}>
        <ConfirmForm {...content} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ConfirmForm({
  statement,
  confirm,
  confirmPending,
  danger = false,
  done,
  action,
  onDone,
}: Omit<ConfirmDialogProps, 'trigger' | 'triggerLabel' | 'title' | 'description'> & {
  onDone: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      statement:
        statement && !data.has('statement') ? 'Select this statement to continue.' : undefined,
    }),
    submit: async () => {
      try {
        await action();
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: done });
      onDone();
      router.refresh();
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      {statement ? <Checkbox name="statement" label={statement} error={errors.statement} /> : null}
      <Button type="submit" variant={danger ? 'danger' : 'primary'} pending={pending}>
        {pending ? confirmPending : confirm}
      </Button>
    </form>
  );
}
