import type { Organisation } from '@dh/api/client';
import { notFound } from 'next/navigation';

/** An owner and a finance member see the payments of the organisation. The API is the protection. */
export const canReadPayments = ({ memberRole }: Pick<Organisation, 'memberRole'>) =>
  memberRole === 'owner' || memberRole === 'finance';

/** Shows the "not found" page to the other members. */
export function readsPayments(organisation: Organisation): void {
  if (!canReadPayments(organisation)) notFound();
}
