'use client';

import { Badge, Button, Field, Input, Notice, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { type AuthFailure, authClient } from '@/lib/auth-client';
import { text, useForm } from '@/lib/use-form';
import { ChangeError } from './change-error';

export function PhoneForm({ number, verified }: { number: string | null; verified: boolean }) {
  const [editing, setEditing] = useState(!verified);
  const [sentTo, setSentTo] = useState<string | null>(null);

  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <p className="text-lg">{number}</p>
        <Badge tone="ok">Confirmed</Badge>
        <Button variant="outline" className="ml-auto" onClick={() => setEditing(true)}>
          Change number
        </Button>
      </div>
    );
  }
  if (sentTo) {
    return (
      <CodeStep
        phoneNumber={sentTo}
        onBack={() => setSentTo(null)}
        onDone={() => {
          setSentTo(null);
          setEditing(false);
        }}
      />
    );
  }
  return (
    <NumberStep
      number={number}
      onSent={setSentTo}
      onCancel={verified ? () => setEditing(false) : undefined}
    />
  );
}

function NumberStep({
  number,
  onSent,
  onCancel,
}: {
  number: string | null;
  onSent: (phoneNumber: string) => void;
  onCancel: (() => void) | undefined;
}) {
  const [error, setError] = useState<AuthFailure | null>(null);
  const clean = (data: FormData) => text(data, 'phone').replace(/[\s().-]/g, '');
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      phone: /^\+[1-9]\d{7,14}$/.test(clean(data))
        ? undefined
        : 'Enter the number with the country code, for example +91 or +1.',
    }),
    submit: async (data) => {
      setError(null);
      const phoneNumber = clean(data);
      const result = await authClient.phoneNumber.sendOtp({ phoneNumber });
      if (result.error) setError(result.error);
      else onSent(phoneNumber);
    },
  });
  return (
    <form {...formProps} className="grid gap-4">
      <ChangeError error={error} />
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Phone number" hint="Start with + and the country code." error={errors.phone}>
        <Input
          name="phone"
          type="tel"
          autoComplete="tel"
          defaultValue={number ?? ''}
          placeholder="+91 98765 43210"
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline" pending={pending}>
          {pending ? 'Sending…' : 'Send code'}
        </Button>
        {onCancel ? (
          <Button variant="quiet" onClick={onCancel}>
            Keep the present number
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function CodeStep({
  phoneNumber,
  onBack,
  onDone,
}: {
  phoneNumber: string;
  onBack: () => void;
  onDone: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<AuthFailure | null>(null);
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      code: /^\d{4,8}$/.test(text(data, 'code')) ? undefined : 'Enter the digits from the message.',
    }),
    submit: async (data) => {
      setError(null);
      const result = await authClient.phoneNumber.verify({
        phoneNumber,
        code: text(data, 'code'),
        updatePhoneNumber: true,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      toast({ title: 'Phone number confirmed' });
      router.refresh();
      onDone();
    },
  });
  return (
    <form {...formProps} className="grid gap-4">
      <p>
        We sent a code to <span className="font-medium">{phoneNumber}</span>.
      </p>
      <ChangeError error={error} />
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Code from the message" error={errors.code}>
        <Input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={8}
          className="text-2xl tracking-[0.3em] tabular-nums"
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" pending={pending}>
          {pending ? 'Checking…' : 'Confirm number'}
        </Button>
        <Button variant="quiet" onClick={onBack}>
          Use a different number
        </Button>
      </div>
    </form>
  );
}
