import type { SignUpStatus } from '@dh/api/client';
import { EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { Case, Filter } from '@/components/case-list';
import { DecisionDialog } from '@/components/decision-dialog';
import { one, Pager } from '@/components/pager';
import { hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { countryName, formatTime, networkNames, signUpStatusNames, statusTone } from '@/lib/text';
import { AddException, RemoveException } from './exception-actions';

export const metadata: Metadata = { title: 'Sign-ups' };

const STATUSES: SignUpStatus[] = ['waiting', 'approved', 'refused'];

export default async function SignUpsPage({ searchParams }: PageProps<'/admin/sign-ups'>) {
  const { me, refusal } = await adminGate('sign_ups.manage');
  if (refusal) return refusal;
  const query = await searchParams;
  const status = STATUSES.find((value) => value === one(query.status)) ?? 'waiting';
  const cursor = one(query.cursor);
  const api = await serverApi();
  const [{ data, nextCursor }, { data: exceptions }, { data: countries }] = await Promise.all([
    api.admin.signUps.list({ status, cursor }),
    api.admin.networkExceptions.list(),
    api.countries(),
  ]);
  const own = countries.filter(({ code }) => hasIn(me, 'sign_ups.manage', code));
  return (
    <>
      <AdminHead
        title="Sign-ups"
        intro="Examine an account that used a VPN, or that the network check could not examine."
      />
      <Filter
        path="/admin/sign-ups"
        name="status"
        label="Status"
        current={status}
        options={STATUSES.map((value) => [value, signUpStatusNames[value]])}
      />
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title="No sign-ups in this list">
            <p>Most accounts do not need a check.</p>
          </EmptyState>
        ) : (
          <ul>
            {data.map((signUp) => (
              <Case
                key={signUp.id}
                title={signUp.userName}
                intro={`${countryName(signUp.countryCode)}, ${formatTime(signUp.createdAt)} UTC`}
                state={{
                  name: signUpStatusNames[signUp.status],
                  tone: statusTone[signUp.status],
                }}
                facts={[
                  ['Network', networkNames[signUp.network]],
                  ['Accounts from this network', String(signUp.sameNetwork)],
                ]}
                actions={
                  signUp.status === 'waiting' ? (
                    <DecisionDialog
                      subject="signUp"
                      id={signUp.id}
                      label={`Decide the sign-up of ${signUp.userName}`}
                      title={`Decide the sign-up of ${signUp.userName}`}
                      description="An approved person can sign in. They get an email."
                      accept="Approve the account"
                      refuse="Refuse the account"
                    />
                  ) : null
                }
              />
            ))}
          </ul>
        )}
      </DataPanel>
      <Pager
        path="/admin/sign-ups"
        query={{ status: status === 'waiting' ? undefined : status, cursor }}
        nextCursor={nextCursor}
      />
      <section aria-labelledby="exceptions" className="mt-10">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div>
            <h2 id="exceptions" className="text-2xl leading-tight">
              Network exceptions
            </h2>
            <p className="text-muted">
              One address can have five accounts. An office or a school can have more.
            </p>
          </div>
          <AddException countries={own.map(({ code, name }) => ({ code, name }))} />
        </div>
        <DataPanel>
          {exceptions.length === 0 ? (
            <EmptyState as="h3" title="No exceptions">
              <p>Add an exception for an address with many true users.</p>
            </EmptyState>
          ) : (
            <ul>
              {exceptions.map((exception) => (
                <li
                  key={exception.id}
                  className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-line border-t py-4 first:border-0"
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="font-medium [overflow-wrap:anywhere]">{exception.reason}</p>
                    <p className="text-muted">
                      {countryName(exception.countryCode)}, a maximum of {exception.maxAccounts}{' '}
                      accounts
                    </p>
                  </div>
                  <RemoveException id={exception.id} reason={exception.reason} />
                </li>
              ))}
            </ul>
          )}
        </DataPanel>
      </section>
    </>
  );
}
