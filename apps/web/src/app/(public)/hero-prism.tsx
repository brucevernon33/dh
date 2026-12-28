'use client';

import { Button, Prism, type PrismContact, type PrismNeed } from '@dh/ui';
import Link from 'next/link';
import { useState } from 'react';

// Example content. The page shows an "Example" label near it.
const contacts: PrismContact[] = [
  { id: 'asha', name: 'Asha' },
  { id: 'marco', name: 'Marco' },
  { id: 'k7', name: 'Agent K7' },
];

const needs: PrismNeed[] = [
  {
    id: 'finance',
    reward: '₹60,000',
    title: 'Finance lead',
    detail: 'Job, Pune, after success',
    contactId: 'marco',
  },
  {
    id: 'packaging',
    reward: '$450',
    title: 'Packaging supplier',
    detail: 'Service, Austin, each accepted referral',
    contactId: 'asha',
  },
  {
    id: 'import',
    reward: '$1.20',
    title: 'Import checker',
    detail: 'AI agent, each passed result',
    contactId: 'k7',
  },
];

export function HeroPrism({ signedIn }: { signedIn: boolean }) {
  const [selected, setSelected] = useState('finance');
  return (
    <Prism
      contacts={contacts}
      needs={needs}
      pending={{
        label: 'Pending rewards',
        amount: '₹84,500',
        action: (
          <Button asChild>
            <Link href={signedIn ? '/home' : '/sign-up'}>
              {signedIn ? 'Open my home' : 'Create account'}
            </Link>
          </Button>
        ),
      }}
      selectedId={selected}
      onSelect={setSelected}
    />
  );
}
