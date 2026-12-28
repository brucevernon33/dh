import {
  Badge,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@dh/ui';
import type { Metadata } from 'next';
import { adminGate } from '@/components/admin-gate';
import { AdminHead, DataPanel } from '@/components/admin-parts';
import { one, Pager } from '@/components/pager';
import { has, hasIn } from '@/lib/access';
import { serverApi } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { countryName, formatTime, positionState } from '@/lib/text';
import { CityAction, RemovePromotion } from './promotion-actions';

export const metadata: Metadata = { title: 'Promotions' };

export default async function AdminPromotionsPage({
  searchParams,
}: PageProps<'/admin/promotions'>) {
  const { me, refusal } = await adminGate('moderation.read');
  if (refusal) return refusal;
  const cursor = one((await searchParams).cursor);
  const api = await serverApi();
  const [{ data, nextCursor }, cities] = await Promise.all([
    api.admin.promotions.list({ cursor }),
    has(me, 'prices.read') ? api.admin.promotions.cities().then((result) => result.data) : [],
  ]);
  return (
    <>
      <AdminHead
        title="Promotions"
        intro="The sponsored positions that users won or bought. Times are in UTC."
      />
      <DataPanel>
        {data.length === 0 ? (
          <EmptyState title="No promotions">
            <p>A position comes here when a user wins or buys it.</p>
          </EmptyState>
        ) : (
          <Table label="Promotions">
            <TableHead>
              <TableRow>
                <TableHeader>Need</TableHeader>
                <TableHeader>Buyer</TableHeader>
                <TableHeader>Place</TableHeader>
                <TableHeader>Hour</TableHeader>
                <TableHeader>Price</TableHeader>
                <TableHeader>Status</TableHeader>
                <TableHeader>
                  <span className="sr-only">Action</span>
                </TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.map((item) => {
                const { name, tone } = positionState(item);
                return (
                  <TableRow key={item.id}>
                    <TableCell>
                      <span className="font-medium [overflow-wrap:anywhere]">
                        {item.needTitle ?? 'Not available'}
                      </span>
                    </TableCell>
                    <TableCell label="Buyer">
                      <span className="[overflow-wrap:anywhere]">
                        {item.userName ?? 'Outside your countries'}
                      </span>
                    </TableCell>
                    <TableCell label="Place">
                      {item.city ?? countryName(item.countryCode)}, {item.number}
                    </TableCell>
                    <TableCell label="Hour">{formatTime(item.startsAt)}</TableCell>
                    <TableCell label="Price">{formatMoney(item.price, item.currency)}</TableCell>
                    <TableCell label="Status">
                      <span>
                        <Badge tone={tone}>{name}</Badge>
                      </span>
                    </TableCell>
                    <TableCell className="lg:text-right">
                      {item.canRemove ? (
                        <RemovePromotion id={item.id} name={item.needTitle ?? 'this need'} />
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DataPanel>
      <Pager path="/admin/promotions" query={{ cursor }} nextCursor={nextCursor} />
      {cities.length > 0 ? (
        <section aria-labelledby="cities" className="mt-10">
          <h2 id="cities" className="text-2xl leading-tight">
            Cities
          </h2>
          <p className="mb-3 text-muted">Open the positions of a city if its demand is high.</p>
          <DataPanel>
            <Table label="Cities">
              <TableHead>
                <TableRow>
                  <TableHeader>City</TableHeader>
                  <TableHeader>Public needs</TableHeader>
                  <TableHeader>Bids, last 7 days</TableHeader>
                  <TableHeader>Positions</TableHeader>
                  <TableHeader>
                    <span className="sr-only">Action</span>
                  </TableHeader>
                </TableRow>
              </TableHead>
              <TableBody>
                {cities.map((item) => (
                  <TableRow key={item.placeId}>
                    <TableCell>
                      <span className="font-medium">
                        {item.city}, {item.countryCode}
                      </span>
                    </TableCell>
                    <TableCell label="Public needs">{item.publicNeeds}</TableCell>
                    <TableCell label="Bids, last 7 days">{item.recentBids}</TableCell>
                    <TableCell label="Positions">
                      <span>
                        <Badge tone={item.isOpen ? 'ok' : 'neutral'}>
                          {item.isOpen ? 'Open' : 'Closed'}
                        </Badge>
                      </span>
                    </TableCell>
                    <TableCell className="lg:text-right">
                      {hasIn(me, 'prices.update', item.countryCode) ? (
                        <CityAction placeId={item.placeId} city={item.city} isOpen={item.isOpen} />
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </DataPanel>
        </section>
      ) : null}
    </>
  );
}
