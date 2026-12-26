'use client';

import {
  Button,
  type ButtonProps,
  Dialog,
  DialogContent,
  Field,
  Notice,
  Textarea,
  useToast,
} from '@dh/ui';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { apiMessage } from '@/lib/browser-api';
import { text, useForm } from '@/lib/use-form';

/** An action throws it to show its message in the form. */
export class FormProblem extends Error {}

/** The API has the same limits. This check only gives a faster message. */
export const reasonError = (reason: string) =>
  reason.length < 5
    ? 'Write a reason with 5 characters or more.'
    : reason.length > 500
      ? 'Use 500 characters or fewer.'
      : undefined;

const AUDIT_HINT =
  'The audit log keeps this text. Do not write an email address or a phone number.';

export function ReasonField({
  error,
  hint = AUDIT_HINT,
  label = 'Reason',
}: {
  error?: string | undefined;
  hint?: string | undefined;
  label?: string | undefined;
}) {
  return (
    <Field label={label} hint={hint} error={error}>
      <Textarea name="reason" maxLength={500} />
    </Field>
  );
}

type ReasonDialogProps = {
  trigger: string;
  triggerLabel: string;
  triggerVariant?: ButtonProps['variant'];
  title: string;
  description: ReactNode;
  confirm: string;
  confirmPending: string;
  danger?: boolean;
  /** Tells who can read the reason. */
  hint?: string;
  /** The name of the text field. */
  label?: string;
  done: string;
  children?: ReactNode;
  action: (reason: string, data: FormData) => Promise<unknown>;
};

/** Names the target, explains the result and asks for a reason before an admin change. */
export function ReasonDialog({
  trigger,
  triggerLabel,
  triggerVariant = 'outline',
  ...content
}: ReasonDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        variant={triggerVariant}
        size="sm"
        aria-label={triggerLabel}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {trigger}
      </Button>
      <DialogContent title={content.title} description={content.description}>
        <ReasonForm {...content} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ReasonForm({
  confirm,
  confirmPending,
  danger = false,
  done,
  hint,
  label,
  children,
  action,
  onDone,
}: Omit<ReasonDialogProps, 'trigger' | 'triggerLabel' | 'title' | 'description'> & {
  onDone: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({ reason: reasonError(text(data, 'reason')) }),
    submit: async (data) => {
      try {
        await action(text(data, 'reason'), data);
      } catch (error) {
        return error instanceof FormProblem ? error.message : apiMessage(error);
      }
      toast({ title: done });
      onDone();
      router.refresh();
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      {children}
      <ReasonField error={errors.reason} hint={hint} label={label} />
      <Button type="submit" variant={danger ? 'danger' : 'primary'} pending={pending}>
        {pending ? confirmPending : confirm}
      </Button>
    </form>
  );
}
