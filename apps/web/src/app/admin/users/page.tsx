import type { UserStatus } from '@dh/api/client';
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { one, Pager } from '@/components/pager';
import { canChangeUser, has } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { formatDate, roleNames, statusTone, userStatusNames } from '@/lib/text';
import { ChangeCredits, UserAction, WarnUser } from './user-action';

export const metadata: Metadata = { title: 'Users' };

const statuses = Object.keys(userStatusNames) as UserStatus[];

export default async function UsersPage({ searchParams }: PageProps<'/admin/users'>) {
  const { me, refusal } = await adminGate('users.read');
  if (refusal) return refusal;

  const params = await searchParams;
  const query = one(params.query)?.slice(0, 254);
  const country = one(params.country)?.toUpperCase();
  const status = statuses.find((item) => item === one(params.status));
  const cursor = one(params.cursor);
  const api = await serverApi();
  const [{ data: users, nextCursor }, { data: countries }] = await Promise.all([
    api.admin.users.list({
      query,
      country: country && /^[A-Z]{2}$/.test(country) ? country : undefined,
      status,
      cursor,
    }),
    api.countries(),
  ]);
  const filtered = Boolean(query || country || status);
  const canAct = has(me, 'moderation.hide');
  const canReadRoles = has(me, 'roles.read');

  return (
    <>
      <AdminHead title="Users" />
      <form
        action="/admin/users"
        className="mb-4 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_10rem_auto]"
      >
        <Field label="Name or full email">
          <Input name="query" type="search" defaultValue={query} maxLength={254} />
        </Field>
        <Field label="Country">
          <Select name="country" defaultValue={country ?? ''}>
            <option value="">All</option>
            {countries.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status">
          <Select name="status" defaultValue={status ?? ''}>
            <option value="">All</option>
            {statuses.map((item) => (
              <option key={item} value={item}>
                {userStatusNames[item]}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="outline" className="min-h-12">
          Find users
        </Button>
      </form>

      <DataPanel>
        {users.length === 0 ? (
          <EmptyState
            title={filtered ? 'No users match' : 'No users in your scope'}
            action={
              filtered ? (
                <Button asChild variant="outline">
                  <Link href="/admin/users">Show all users</Link>
                </Button>
              ) : undefined
            }
          >
            <p>
              {filtered
                ? 'Use fewer filters, or a shorter part of the name.'
                : 'New users show here after they create an account.'}
            </p>
          </EmptyState>
        ) : (
          <Table label="Users">
            <TableHead>
              <TableRow>
                <TableHeader>User</TableHeader>
                <TableHeader>Country</TableHeader>
                <TableHeader>Status</TableHeader>
                {canReadRoles ? <TableHeader>Roles</TableHeader> : null}
                <TableHeader>Second step</TableHeader>
                <TableHeader>Joined</TableHeader>
                {canAct ? (
                  <TableHeader>
                    <span className="sr-only">Action</span>
                  </TableHeader>
                ) : null}
              </TableRow>
            </TableHead>
            <TableBody>
              {users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell>
                    <span className="flex items-center gap-3">
                      <Avatar name={user.name} className="size-9" />
                      <span className="min-w-0">
                        <span className="block font-medium">{user.name}</span>
                        <span className="block text-muted [overflow-wrap:anywhere]">
                          {user.email}
                        </span>
                        {user.emailVerified ? null : (
                          <span className="block text-warn">Email not confirmed</span>
                        )}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell label="Country">{user.countryCode}</TableCell>
                  <TableCell label="Status">
                    <span>
                      <Badge tone={statusTone[user.status]}>{userStatusNames[user.status]}</Badge>
                    </span>
                  </TableCell>
                  {canReadRoles ? (
                    <TableCell label="Roles">
                      {user.roles.length === 0 ? (
                        <span className="text-muted">None</span>
                      ) : (
                        <span>
                          {user.roles.map((grant) => (
                            <span key={grant.id} className="block">
                              {roleNames[grant.role]}
                              {grant.countryCode ? `, ${grant.countryCode}` : ''}
                            </span>
                          ))}
                        </span>
                      )}
                    </TableCell>
                  ) : null}
                  <TableCell label="Second step">{user.twoFactorEnabled ? 'On' : 'Off'}</TableCell>
                  <TableCell label="Joined" className="whitespace-nowrap">
                    {formatDate(user.createdAt)}
                  </TableCell>
                  {canAct ? (
                    <TableCell className="lg:text-right">
                      <span className="inline-flex flex-wrap gap-2 lg:justify-end">
                        {canChangeUser(me, user, 'moderation.hide') ? (
                          <WarnUser id={user.id} name={user.name} />
                        ) : null}
                        {canChangeUser(me, user, 'payments.manage') ? (
                          <ChangeCredits id={user.id} name={user.name} />
                        ) : null}
                        {canChangeUser(me, user) ? (
                          <UserAction
                            user={{
                              id: user.id,
                              name: user.name,
                              email: user.email,
                              status: user.status,
                            }}
                          />
                        ) : null}
                      </span>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DataPanel>
      <Pager
        path="/admin/users"
        query={{ query, country, status, cursor }}
        nextCursor={nextCursor}
      />
    </>
  );
}
