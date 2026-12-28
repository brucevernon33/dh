import { EmptyState, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { one, Pager } from '@/components/pager';
import { canRevoke, grantableRoles, hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { formatDate, roleNames } from '@/lib/text';
import { GrantRole } from './grant-role';
import { RevokeRole } from './revoke-role';

export const metadata: Metadata = { title: 'Roles' };

export default async function RolesPage({ searchParams }: PageProps<'/admin/roles'>) {
  const { me, refusal } = await adminGate('roles.read');
  if (refusal) return refusal;
  const cursor = one((await searchParams).cursor);
  const api = await serverApi();
  const [{ data: grants, nextCursor }, { data: countries }] = await Promise.all([
    api.admin.roles.list({ cursor }),
    api.admin.countries.list(),
  ]);
  const roles = grantableRoles(me);

  return (
    <>
      <AdminHead
        title="Roles"
        intro="Each person here can open admin pages."
        action={
          roles.length > 0 ? (
            <GrantRole
              roles={roles}
              myId={me.user.id}
              global={hasIn(me, 'roles.grant', null)}
              countries={countries
                .filter((country) => hasIn(me, 'roles.grant', country.code))
                .map(({ code, name }) => ({ code, name }))}
            />
          ) : undefined
        }
      />
      <DataPanel>
        {grants.length === 0 ? (
          <EmptyState title="No roles in your scope">
            <p>A person shows here after you grant a role.</p>
          </EmptyState>
        ) : (
          <Table label="Roles">
            <TableHead>
              <TableRow>
                <TableHeader>Person</TableHeader>
                <TableHeader>Role</TableHeader>
                <TableHeader>Country</TableHeader>
                <TableHeader>Granted</TableHeader>
                <TableHeader>
                  <span className="sr-only">Action</span>
                </TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {grants.map((grant) => {
                const person = grant.user.name ?? 'A user outside your scope';
                return (
                  <TableRow key={grant.id}>
                    <TableCell>
                      <span>
                        <span className="block font-medium">
                          {person}
                          {grant.user.id === me.user.id ? ' (you)' : ''}
                        </span>
                        <span className="block text-muted [overflow-wrap:anywhere]">
                          {grant.user.email}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell label="Role">{roleNames[grant.role]}</TableCell>
                    <TableCell label="Country">{grant.countryCode ?? 'All'}</TableCell>
                    <TableCell label="Granted" className="whitespace-nowrap">
                      {formatDate(grant.createdAt)}
                    </TableCell>
                    <TableCell className="lg:text-right">
                      {canRevoke(me, grant) ? (
                        <RevokeRole id={grant.id} person={person} role={roleNames[grant.role]} />
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DataPanel>
      <Pager path="/admin/roles" query={{ cursor }} nextCursor={nextCursor} />
    </>
  );
}
