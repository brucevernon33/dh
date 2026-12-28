'use client';

import { Button, Dialog, DialogContent, Field, Input, Notice, Skeleton, useToast } from '@dh/ui';
import { useCallback, useEffect, useState } from 'react';
import { type AuthFailure, authClient } from '@/lib/auth-client';
import { deviceName, formatDate } from '@/lib/text';
import { text, useForm } from '@/lib/use-form';
import { ChangeError } from './change-error';

type Passkey = { id: string; name?: string | undefined; createdAt: Date | string };

export function PasskeyList({ timeZone }: { timeZone: string }) {
  const toast = useToast();
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Passkey | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    const result = await authClient.$fetch<Passkey[]>('/passkey/list-user-passkeys');
    if (result.error || !result.data) setFailed(true);
    else setPasskeys(result.data);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (failed) {
    return (
      <Notice tone="danger">
        <p>Your passkeys did not load.</p>
        <button type="button" onClick={load} className="min-h-11 font-medium text-link">
          Try again
        </button>
      </Notice>
    );
  }
  if (!passkeys) {
    return (
      <div role="status" className="grid gap-3">
        <span className="sr-only">Your passkeys load.</span>
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-11 w-40" />
      </div>
    );
  }

  return (
    <>
      {passkeys.length === 0 ? (
        <p>You have no passkeys.</p>
      ) : (
        <ul>
          {passkeys.map((passkey) => (
            <li
              key={passkey.id}
              className="flex min-h-15 items-center gap-4 border-line border-b py-2 first:pt-0"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{passkey.name || 'Passkey'}</p>
                <p className="text-[0.9375rem] text-muted">
                  Added {formatDate(new Date(passkey.createdAt).toISOString(), timeZone)}
                </p>
              </div>
              <Button
                variant="quiet"
                size="sm"
                aria-label={`Remove passkey ${passkey.name || ''}`.trim()}
                onClick={() => setRemoving(passkey)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button variant="outline" className="mt-4" onClick={() => setAdding(true)}>
        Add a passkey
      </Button>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent
          title="Add a passkey"
          description="Your browser asks for your fingerprint, face or device PIN."
        >
          <AddPasskey
            onDone={() => {
              setAdding(false);
              toast({
                title: 'Passkey added',
                description: 'Sign out and use it at your next sign-in.',
              });
              load();
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        {removing ? (
          <DialogContent
            title={`Remove ${removing.name || 'this passkey'}?`}
            description="You cannot sign in with this passkey after you remove it."
          >
            <RemovePasskey
              id={removing.id}
              onDone={() => {
                setRemoving(null);
                toast({ title: 'Passkey removed' });
                load();
              }}
            />
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}

function AddPasskey({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState<AuthFailure | null>(null);
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({ name: text(data, 'name') ? undefined : 'Enter a name.' }),
    submit: async (data) => {
      setError(null);
      const result = await authClient.passkey.addPasskey({ name: text(data, 'name') });
      if (result?.error) setError(result.error);
      else onDone();
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      <ChangeError error={error} />
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Name" hint="Use a name that helps you find it later." error={errors.name}>
        <Input name="name" maxLength={60} defaultValue={deviceName(navigator.userAgent)} />
      </Field>
      <Button type="submit" pending={pending}>
        {pending ? 'Waiting for your device…' : 'Create passkey'}
      </Button>
    </form>
  );
}

function RemovePasskey({ id, onDone }: { id: string; onDone: () => void }) {
  const [error, setError] = useState<AuthFailure | null>(null);
  const [pending, setPending] = useState(false);
  const remove = async () => {
    setPending(true);
    setError(null);
    const result = await authClient.$fetch('/passkey/delete-passkey', {
      method: 'POST',
      body: { id },
    });
    setPending(false);
    if (result.error) setError(result.error);
    else onDone();
  };
  return (
    <div className="grid gap-5">
      <ChangeError error={error} />
      <Button variant="danger" pending={pending} onClick={remove}>
        {pending ? 'Removing…' : 'Remove passkey'}
      </Button>
    </div>
  );
}
