'use client';

import type { AuthStrength } from '@dh/api/client';
import { Badge, Button, Dialog, DialogContent, Field, Input, Notice, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { renderSVG } from 'uqr';
import { PasswordInput } from '@/components/password-input';
import { type AuthFailure, authClient, signInAgain } from '@/lib/auth-client';
import { text, useForm } from '@/lib/use-form';
import { ChangeError } from './change-error';

type Mode = 'enable' | 'codes' | 'disable';
type Step =
  | { name: 'password' }
  | { name: 'scan'; uri: string; codes: string[] }
  | { name: 'codes'; codes: string[]; first: boolean };

const titles: Record<Mode, string> = {
  enable: 'Set up an authenticator app',
  codes: 'Make new backup codes',
  disable: 'Remove the authenticator app',
};

export function TwoFactorSetup({
  enabled,
  authStrength,
}: {
  enabled: boolean;
  authStrength: AuthStrength;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode | null>(null);
  const close = () => {
    setMode(null);
    router.refresh();
  };

  return (
    <>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Badge tone={enabled ? 'ok' : 'neutral'}>{enabled ? 'On' : 'Off'}</Badge>
        {enabled ? 'You enter a code at each sign-in.' : 'You do not enter a code at sign-in.'}
      </p>
      {enabled && authStrength === 'password' ? (
        <p className="mt-3 text-muted">
          This session started before the setup. Sign in again to use the code.
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        {enabled ? (
          <>
            <Button variant="outline" onClick={() => setMode('codes')}>
              Make new backup codes
            </Button>
            <Button variant="quiet" onClick={() => setMode('disable')}>
              Remove app
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={() => setMode('enable')}>
            Set up app
          </Button>
        )}
      </div>
      <Dialog open={mode !== null} onOpenChange={(open) => !open && close()}>
        {mode ? (
          <DialogContent
            title={titles[mode]}
            // A click outside must not hide backup codes that the user did not save.
            onInteractOutside={(event) => event.preventDefault()}
          >
            <Steps mode={mode} onClose={close} />
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}

function Steps({ mode, onClose }: { mode: Mode; onClose: () => void }) {
  const toast = useToast();
  const [step, setStep] = useState<Step>({ name: 'password' });

  if (step.name === 'scan') {
    return (
      <Scan
        uri={step.uri}
        onDone={() => setStep({ name: 'codes', codes: step.codes, first: true })}
      />
    );
  }
  if (step.name === 'codes') {
    return <BackupCodes codes={step.codes} first={step.first} onClose={onClose} />;
  }
  return (
    <ConfirmPassword
      mode={mode}
      onEnabled={(uri, codes) => setStep({ name: 'scan', uri, codes })}
      onCodes={(codes) => setStep({ name: 'codes', codes, first: false })}
      onDisabled={() => {
        toast({ title: 'Authenticator app removed' });
        onClose();
      }}
    />
  );
}

function ConfirmPassword({
  mode,
  onEnabled,
  onCodes,
  onDisabled,
}: {
  mode: Mode;
  onEnabled: (uri: string, codes: string[]) => void;
  onCodes: (codes: string[]) => void;
  onDisabled: () => void;
}) {
  const [error, setError] = useState<AuthFailure | null>(null);
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      password: data.get('password') ? undefined : 'Enter your password.',
    }),
    submit: async (data) => {
      setError(null);
      const password = String(data.get('password'));
      if (mode === 'enable') {
        const result = await authClient.twoFactor.enable({ password });
        if (result.error) setError(result.error);
        else if ('totpURI' in result.data) onEnabled(result.data.totpURI, result.data.backupCodes);
        else return 'The setup did not start. Try again.';
      } else if (mode === 'codes') {
        const result = await authClient.twoFactor.generateBackupCodes({ password });
        if (result.error) setError(result.error);
        else onCodes(result.data.backupCodes);
      } else {
        const result = await authClient.twoFactor.disable({ password });
        if (result.error) setError(result.error);
        else onDisabled();
      }
    },
  });
  const words = {
    enable: { intro: 'Confirm your password to start.', button: 'Continue' },
    codes: {
      intro: 'Your old backup codes stop when you make new ones.',
      button: 'Make new codes',
    },
    disable: {
      intro: 'After this, your account has less protection. Admin pages can close for you.',
      button: 'Remove app',
    },
  }[mode];
  return (
    <form {...formProps} className="grid gap-5">
      <p className="text-muted">{words.intro}</p>
      <ChangeError error={error} />
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Password" error={errors.password}>
        <PasswordInput name="password" autoComplete="current-password" />
      </Field>
      <Button type="submit" pending={pending} variant={mode === 'disable' ? 'danger' : 'primary'}>
        {pending ? 'Checking…' : words.button}
      </Button>
    </form>
  );
}

function Scan({ uri, onDone }: { uri: string; onDone: () => void }) {
  const [error, setError] = useState<AuthFailure | null>(null);
  const secret = new URL(uri).searchParams.get('secret') ?? '';
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      code: /^\d{6}$/.test(text(data, 'code').replace(/\s/g, '')) ? undefined : 'Enter 6 digits.',
    }),
    submit: async (data) => {
      setError(null);
      const result = await authClient.twoFactor.verifyTotp({
        code: text(data, 'code').replace(/\s/g, ''),
      });
      if (result.error) setError(result.error);
      else onDone();
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      <div className="grid items-center gap-5 sm:grid-cols-[11rem_minmax(0,1fr)]">
        <div
          role="img"
          aria-label="QR code for your authenticator app"
          className="mx-auto w-44 overflow-hidden rounded-field bg-[#fff] p-1 [&_svg]:block [&_svg]:w-full"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: uqr makes only rectangles.
          dangerouslySetInnerHTML={{
            __html: renderSVG(uri, { border: 2, whiteColor: '#ffffff', blackColor: '#26102a' }),
          }}
        />
        <div>
          <p>Scan this code with your authenticator app.</p>
          <p className="mt-3 text-[0.9375rem] text-muted">Or enter this key in the app:</p>
          <p className="mt-1 select-all break-all font-medium" data-testid="totp-secret">
            {secret.match(/.{1,4}/g)?.join(' ')}
          </p>
        </div>
      </div>
      <ChangeError error={error} />
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Code from the app" error={errors.code}>
        <Input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          className="text-2xl tracking-[0.3em] tabular-nums"
        />
      </Field>
      <Button type="submit" pending={pending}>
        {pending ? 'Checking…' : 'Confirm code'}
      </Button>
    </form>
  );
}

function BackupCodes({
  codes,
  first,
  onClose,
}: {
  codes: string[];
  first: boolean;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="grid gap-5">
      <Notice tone="warn" title="Save your backup codes now">
        We show them only one time. Each code signs you in one time if you lose your phone.
      </Notice>
      <ul
        aria-label="Backup codes"
        className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-field bg-sunken p-5 font-medium tabular-nums"
      >
        {codes.map((code) => (
          <li key={code} className="break-all">
            {code}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={copy}>
          {copied ? 'Copied' : 'Copy codes'}
        </Button>
        {first ? (
          <Button onClick={() => signInAgain('/security')}>I saved them. Sign in again</Button>
        ) : (
          <Button onClick={onClose}>I saved them</Button>
        )}
      </div>
      {first ? (
        <p className="text-[0.9375rem] text-muted">
          The app is on. Sign in again with a code to open pages that need a strong sign-in.
        </p>
      ) : null}
    </div>
  );
}
