import { Badge } from '@dh/ui';
import type { Metadata } from 'next';
import { PageHead, Panel, Section } from '@/components/page-head';
import { requireMe, serverApi } from '@/lib/api';
import { decisionState, formatDate, privacyKindNames } from '@/lib/text';
import { CorrectAction, DeleteAction, ExportButton } from './data-actions';

export const metadata: Metadata = { title: 'Your data' };

export default async function MyDataPage() {
  await requireMe();
  const { data } = await (await serverApi()).privacy.list();
  const isOpen = (kind: 'correct' | 'delete') =>
    data.some((request) => request.kind === kind && request.status === 'open');
  const waits = <p className="text-muted">An administrator examines your request.</p>;
  return (
    <>
      <PageHead title="Your data" intro="Download, correct or delete the data of your account." />
      <Panel>
        <Section
          id="export"
          title="Download your data"
          intro="The file contains your account, needs, referrals, reviews and payments."
        >
          <ExportButton />
        </Section>
        <Section
          id="correct"
          title="Correct your data"
          intro="Use this for data that you cannot change, for example your country."
        >
          {isOpen('correct') ? waits : <CorrectAction />}
        </Section>
        <Section
          id="delete"
          title="Delete your account"
          intro="Complete your open rewards, payouts and referrals first. The records of the money stay, without your name."
        >
          {isOpen('delete') ? waits : <DeleteAction />}
        </Section>
        {data.length > 0 ? (
          <Section id="requests" title="Your requests">
            <ul>
              {data.map((request) => {
                const { name, tone } = decisionState(request);
                return (
                  <li
                    key={request.id}
                    className="border-line border-t py-4 first:border-0 first:pt-0"
                  >
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <p className="font-medium">{privacyKindNames[request.kind]}</p>
                      <Badge tone={tone}>{name}</Badge>
                      <p className="text-muted">{formatDate(request.createdAt)}</p>
                    </div>
                    {request.details ? (
                      <p className="mt-1 [overflow-wrap:anywhere]">{request.details}</p>
                    ) : null}
                    {request.decision ? (
                      <p className="mt-1 [overflow-wrap:anywhere]">Decision: {request.decision}</p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Section>
        ) : null}
      </Panel>
    </>
  );
}
