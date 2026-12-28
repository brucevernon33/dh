import { PARTNER_STATUSES } from '@dh/api/client';
import { Badge, EmptyState } from '@dh/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { NavLink } from '@/components/nav-link';
import { hrefWith, one, Pager } from '@/components/pager';
import { serverApi } from '@/lib/api';
import { formatPercent } from '@/lib/money';
import {
  countryName,
  formatTime,
  partnerModeNames,
  partnerStatusNames,
  scopeText,
  statusTone,
} from '@/lib/text';
import { ApplicationActions, PartnerActions, ShareActions } from './partner-actions';

export const metadata: Metadata = { title: 'Partners' };

export default async function AdminPartnersPage({ searchParams }: PageProps<'/admin/partners'>) {
  const { refusal } = await adminGate('partners.manage');
  if (refusal) return refusal;
  const params = await searchParams;
  const cursor = one(params.cursor);
  const status = PARTNER_STATUSES.find((item) => item === one(params.status));
  const { data, nextCursor } = await (await serverApi()).admin.partners.list({ cursor, status });
  return (
    <>
      <AdminHead
        title="Partners"
        intro="Examine the website and the return addresses. A partner acts only for a person who gives consent."
      />
      <nav aria-label="State" className="mb-4 flex flex-wrap gap-1">
        <NavLink href="/admin/partners" label="All" current={!status} />
        {PARTNER_STATUSES.map((item) => (
          <NavLink
            key={item}
            href={hrefWith('/admin/partners', { status: item })}
            label={partnerStatusNames[item]}
            current={status === item}
          />
        ))}
      </nav>
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title="No partners">
            <p>New requests come here.</p>
          </EmptyState>
        ) : (
          <ul>
            {data.map((partner) => (
              <li key={partner.id} className="border-line border-t py-5 first:border-0">
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                  <div className="min-w-0 flex-1 basis-72">
                    <h2 className="flex flex-wrap items-center gap-2 font-medium text-lg tracking-normal">
                      {partner.name}
                      <Badge>{partnerModeNames[partner.mode]}</Badge>
                      <Badge tone={statusTone[partner.status]}>
                        {partnerStatusNames[partner.status]}
                      </Badge>
                    </h2>
                    <p className="text-muted [overflow-wrap:anywhere]">
                      {partner.website}, {countryName(partner.countryCode)}
                    </p>
                    <p className="text-muted">
                      {partner.ownerName ? `Owner: ${partner.ownerName}. ` : ''}
                      Asked {formatTime(partner.createdAt)}. Share:{' '}
                      {formatPercent(partner.shareBps)} of the commission
                    </p>
                    {partner.mode === 'live' && partner.status === 'active' ? (
                      <Link href={`/admin/partners/${partner.id}`} className="text-link">
                        Payments of {partner.name}
                      </Link>
                    ) : null}
                    {partner.decision ? (
                      <p className="mt-1 [overflow-wrap:anywhere]">{partner.decision}</p>
                    ) : null}
                  </div>
                  {partner.canDecide ? (
                    <PartnerActions id={partner.id} name={partner.name} status={partner.status} />
                  ) : (
                    <p className="text-muted">A different administrator must decide.</p>
                  )}
                </div>
                {partner.proposals.map((proposal) => (
                  <div
                    key={proposal.id}
                    className="mt-4 flex flex-wrap items-center justify-between gap-3 border-line border-l-2 pl-4"
                  >
                    <p className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
                      Proposed share: {formatPercent(proposal.shareBps)}. {proposal.reason}
                    </p>
                    {partner.canDecide ? (
                      <ShareActions
                        id={proposal.id}
                        name={partner.name}
                        share={formatPercent(proposal.shareBps)}
                        canApprove={proposal.canApprove}
                      />
                    ) : null}
                  </div>
                ))}
                {partner.clients.map((client) => (
                  <div
                    key={client.id}
                    className="mt-4 flex flex-wrap items-start justify-between gap-3 border-line border-l-2 pl-4"
                  >
                    <div className="min-w-0 flex-1 basis-60">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        {client.name}
                        <Badge tone={statusTone[client.status]}>
                          {partnerStatusNames[client.status]}
                        </Badge>
                      </p>
                      <p className="text-[0.9375rem] text-muted [overflow-wrap:anywhere]">
                        Returns to {client.redirectUris.join(', ')}
                      </p>
                      <p className="text-[0.9375rem] text-muted">
                        {scopeText(client.scopes).join('. ')}
                      </p>
                    </div>
                    {partner.canDecide && client.status !== 'stopped' ? (
                      <ApplicationActions
                        id={client.id}
                        name={client.name}
                        canApprove={client.status === 'waiting' && partner.status === 'active'}
                      />
                    ) : null}
                  </div>
                ))}
              </li>
            ))}
          </ul>
        )}
      </DataPanel>
      <Pager path="/admin/partners" query={{ cursor, status }} nextCursor={nextCursor} />
    </>
  );
}
