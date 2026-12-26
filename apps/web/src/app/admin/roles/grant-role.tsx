'use client';

import type { AdminUser, PlatformRole } from '@dh/api/client';
import {
  Avatar,
  Button,
  Dialog,
  DialogContent,
  Field,
  Input,
  Notice,
  Select,
  useToast,
} from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ReasonField, reasonError } from '@/components/reason-dialog';
import { api, apiMessage } from '@/lib/browser-api';
import { roleDescriptions, roleNames } from '@/lib/text';
import { text, useForm } from '@/lib/use-form';

type Option = { code: string; name: string };
type GrantProps = { roles: PlatformRole[]; countries: Option[]; global: boolean; myId: string };

const NEEDS_COUNTRY: PlatformRole[] = ['country_superadmin', 'country_developer'];

export function GrantRole(props: GrantProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Grant a role
      </Button>
      <DialogContent title="Grant a role">
        <GrantFlow {...props} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function GrantFlow({ onDone, ...props }: GrantProps & { onDone: () => void }) {
  const [user, setUser] = useState<AdminUser | null>(null);
  if (!user) return <FindUser myId={props.myId} onSelect={setUser} />;
  return <GrantForm {...props} user={user} onChange={() => setUser(null)} onDone={onDone} />;
}

function FindUser({ myId, onSelect }: { myId: string; onSelect: (user: AdminUser) => void }) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const words = query.trim();

  useEffect(() => {
    if (words.length < 2) {
      setUsers(null);
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const found = await api.admin.users.list(
          { query: words, status: 'active', limit: 6 },
          abort.signal,
        );
        setUsers(found.data.filter((user) => user.id !== myId));
        setError(null);
      } catch (cause) {
        if (!abort.signal.aborted) setError(apiMessage(cause));
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [words, myId]);

  return (
    <div className="grid gap-4">
      <Field label="Find the person" hint="Enter a part of the name, or the full email address.">
        <Input
          type="search"
          value={query}
          maxLength={254}
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
        />
      </Field>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div aria-live="polite">
        {users && users.length === 0 ? (
          <p className="text-muted">No active user matches “{words}”.</p>
        ) : null}
        {users && users.length > 0 ? (
          <ul aria-label="Matches" className="-mx-2">
            {users.map((user) => (
              <li key={user.id}>
                <button
                  type="button"
                  disabled={!user.emailVerified}
                  onClick={() => onSelect(user)}
                  className="flex w-full items-center gap-3 rounded-field px-2 py-2 text-left hover:bg-sunken disabled:cursor-not-allowed"
                >
                  <Avatar name={user.name} className="size-9" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{user.name}</span>
                    <span className="block truncate text-[0.9375rem] text-muted">
                      {user.email}, {user.countryCode}
                      {user.emailVerified ? '' : ' (email not confirmed)'}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

function GrantForm({
  user,
  roles,
  countries,
  global,
  onChange,
  onDone,
}: Omit<GrantProps, 'myId'> & { user: AdminUser; onChange: () => void; onDone: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [role, setRole] = useState<PlatformRole | ''>('');
  const showCountry = role !== '' && role !== 'global_superadmin';
  const allowGlobal = global && role !== '' && !NEEDS_COUNTRY.includes(role);

  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      role: role ? undefined : 'Select a role.',
      countryCode: showCountry && !text(data, 'countryCode') ? 'Select a country.' : undefined,
      reason: reasonError(text(data, 'reason')),
    }),
    submit: async (data) => {
      if (!role) return;
      const country = text(data, 'countryCode');
      try {
        await api.admin.roles.grant({
          userId: user.id,
          role,
          countryCode: showCountry && country !== 'all' ? country : null,
          reason: text(data, 'reason'),
        });
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: `${user.name} has a new role`, description: roleNames[role] });
      onDone();
      router.refresh();
    },
  });

  return (
    <form {...formProps} className="grid gap-5">
      <div className="flex items-center gap-3 rounded-field bg-sunken py-2 pr-2 pl-3">
        <Avatar name={user.name} className="size-9" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{user.name}</span>
          <span className="block truncate text-[0.9375rem] text-muted">{user.email}</span>
        </span>
        <Button variant="quiet" size="sm" onClick={onChange} aria-label="Select a different person">
          Change
        </Button>
      </div>
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Role" hint={role ? roleDescriptions[role] : undefined} error={errors.role}>
        <Select
          name="role"
          value={role}
          onChange={(event) => setRole(event.target.value as PlatformRole)}
        >
          <option value="" disabled>
            Select a role
          </option>
          {roles.map((item) => (
            <option key={item} value={item}>
              {roleNames[item]}
            </option>
          ))}
        </Select>
      </Field>
      {showCountry ? (
        <Field label="Country" error={errors.countryCode}>
          <Select name="countryCode" key={String(allowGlobal)} defaultValue="">
            <option value="" disabled>
              Select a country
            </option>
            {allowGlobal ? <option value="all">All countries</option> : null}
            {countries.map((country) => (
              <option key={country.code} value={country.code}>
                {country.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <ReasonField error={errors.reason} />
      <Button type="submit" pending={pending}>
        {pending ? 'Granting…' : 'Grant role'}
      </Button>
    </form>
  );
}
