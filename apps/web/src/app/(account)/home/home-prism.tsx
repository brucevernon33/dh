'use client';

import { Button, Prism, type PrismContact, type PrismNeed } from '@dh/ui';
import Link from 'next/link';
import { useState } from 'react';

type HomePrismProps = { contacts: PrismContact[]; needs: PrismNeed[]; openReferrals: string };

/** The open referrals of the user, or the newest needs if there are no referrals. */
export function HomePrism({ contacts, needs, openReferrals }: HomePrismProps) {
  const [selected, setSelected] = useState(needs[0]?.id ?? null);
  return (
    <Prism
      contacts={contacts}
      needs={needs}
      selectedId={selected}
      onSelect={setSelected}
      emptyContacts="Your contacts"
      emptyNeeds={
        <>
          <span className="block text-2xl leading-tight tracking-display">No needs yet</span>
          <span className="mt-1.5 block text-[0.9375rem]">
            Needs that you can fill will show here.
          </span>
        </>
      }
      pending={{
        label: 'Open referrals',
        amount: openReferrals,
        action: (
          <Button asChild>
            <Link href={selected ? `/needs/${selected}` : '/needs/new'}>
              {selected ? 'Open this need' : 'Post a need'}
            </Link>
          </Button>
        ),
      }}
    />
  );
}
