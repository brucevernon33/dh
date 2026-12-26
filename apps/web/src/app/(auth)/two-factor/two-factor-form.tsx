'use client';

import { Button, Field, Input, Notice, Tabs, TabsContent, TabsList, TabsTrigger } from '@dh/ui';
import Link from 'next/link';
import { authClient, authMessage } from '@/lib/auth-client';
import { withNext } from '@/lib/next-path';
import { text, useForm } from '@/lib/use-form';

function CodeForm({ kind, next }: { kind: 'totp' | 'backup'; next: string }) {
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => {
      const code = text(data, 'code');
      if (kind === 'totp') {
        return { code: /^\d{6}$/.test(code.replace(/\s/g, '')) ? undefined : 'Enter 6 digits.' };
      }
      return { code: code ? undefined : 'Enter one of your backup codes.' };
    },
    submit: async (data) => {
      const code = text(data, 'code').replace(/\s/g, '');
      const result =
        kind === 'totp'
          ? await authClient.twoFactor.verifyTotp({ code })
          : await authClient.twoFactor.verifyBackupCode({ code });
      if (result.error) return authMessage(result.error);
      window.location.assign(next);
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      {kind === 'totp' ? (
        <Field
          label="Code"
          hint="Open your authenticator app and enter the 6 digits."
          error={errors.code}
        >
          <Input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            className="text-2xl tracking-[0.3em] tabular-nums"
          />
        </Field>
      ) : (
        <Field label="Backup code" hint="Each backup code operates one time." error={errors.code}>
          <Input name="code" autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </Field>
      )}
      <Button type="submit" pending={pending}>
        {pending ? 'Checking…' : 'Confirm and sign in'}
      </Button>
    </form>
  );
}

export function TwoFactorForm({ next }: { next: string }) {
  return (
    <>
      <Tabs defaultValue="totp">
        <TabsList aria-label="Type of code">
          <TabsTrigger value="totp">App code</TabsTrigger>
          <TabsTrigger value="backup">Backup code</TabsTrigger>
        </TabsList>
        <TabsContent value="totp">
          <CodeForm kind="totp" next={next} />
        </TabsContent>
        <TabsContent value="backup">
          <CodeForm kind="backup" next={next} />
        </TabsContent>
      </Tabs>
      <p className="mt-4">
        <Link
          href={withNext('/sign-in', next)}
          className="inline-flex min-h-11 items-center text-link"
        >
          Go back to sign-in
        </Link>
      </p>
    </>
  );
}
