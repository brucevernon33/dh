'use client';

import { Button, type ButtonProps, Dialog, DialogContent, Notice, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { FormProblem } from '@/components/reason-dialog';
import { apiMessage } from '@/lib/browser-api';
import { useForm } from '@/lib/use-form';

export type SecretValue = { label: string; value: string };

type SecretDialogProps = {
  trigger: string;
  triggerVariant?: ButtonProps['variant'];
  title: string;
  description: ReactNode;
  confirm: string;
  confirmPending: string;
  /** The title after the action. */
  done: string;
  children?: ReactNode;
  validate?: (data: FormData) => Record<string, string | undefined>;
  action: (data: FormData) => Promise<SecretValue[]>;
};

/** Does an action that gives a secret, and shows the secret one time. */
export function SecretDialog({ trigger, triggerVariant, ...content }: SecretDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<SecretValue[] | null>(null);
  const change = (isOpen: boolean) => {
    setOpen(isOpen);
    if (isOpen || !values) return;
    setValues(null);
    router.refresh();
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <Button
        variant={triggerVariant ?? 'primary'}
        aria-haspopup="dialog"
        onClick={() => change(true)}
      >
        {trigger}
      </Button>
      <DialogContent
        title={values ? content.done : content.title}
        description={
          values ? 'Copy these values now. We cannot show them again.' : content.description
        }
      >
        {values ? (
          <SecretList values={values} onDone={() => change(false)} />
        ) : (
          <SecretForm {...content} onDone={setValues} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SecretForm({
  confirm,
  confirmPending,
  children,
  validate,
  action,
  onDone,
}: Pick<SecretDialogProps, 'confirm' | 'confirmPending' | 'children' | 'validate' | 'action'> & {
  onDone: (values: SecretValue[]) => void;
}) {
  const { formProps, errors, formError, pending } = useForm({
    ...(validate && { validate }),
    submit: async (data) => {
      try {
        onDone(await action(data));
      } catch (error) {
        return error instanceof FormProblem ? error.message : apiMessage(error);
      }
    },
  });
  const problem = formError ?? Object.values(errors).find(Boolean);
  return (
    <form {...formProps} className="grid gap-5">
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {children}
      <Button type="submit" pending={pending}>
        {pending ? confirmPending : confirm}
      </Button>
    </form>
  );
}

export function SecretList({ values, onDone }: { values: SecretValue[]; onDone: () => void }) {
  const toast = useToast();
  const copy = async ({ label, value }: SecretValue) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: `${label} copied` });
    } catch {
      toast({ title: 'Select the text and copy it', tone: 'danger' });
    }
  };
  return (
    <div className="grid gap-5">
      <dl className="grid gap-4">
        {values.map((item) => (
          <div key={item.label}>
            <dt className="text-muted">{item.label}</dt>
            <dd className="flex items-center gap-3">
              <code className="min-w-0 flex-1 select-all text-[0.9375rem] [overflow-wrap:anywhere]">
                {item.value}
              </code>
              <Button
                variant="outline"
                size="sm"
                aria-label={`Copy ${item.label.toLowerCase()}`}
                onClick={() => copy(item)}
              >
                Copy
              </Button>
            </dd>
          </div>
        ))}
      </dl>
      <Button onClick={onDone}>I copied the values</Button>
    </div>
  );
}
