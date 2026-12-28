'use client';

import { Prism } from '@dh/ui';

/** There are no needs and no referrals in step 1. Thus, the picture has only its empty state. */
export function HomePrism() {
  return (
    <Prism
      contacts={[]}
      needs={[]}
      selectedId={null}
      onSelect={() => {}}
      emptyContacts="Your contacts"
      emptyNeeds={
        <>
          <span className="block text-2xl leading-tight tracking-display">No needs yet</span>
          <span className="mt-1.5 block text-[0.9375rem]">
            Needs that you can fill will show here. You cannot post or refer yet.
          </span>
        </>
      }
      pending={{
        label: 'Pending rewards',
        note: (
          <span className="mt-1 block max-w-[11ch] text-[2rem] leading-[1.1] tracking-display">
            Nothing pending
          </span>
        ),
      }}
    />
  );
}
