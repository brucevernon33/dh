import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal-page';

export const metadata: Metadata = { title: 'Terms of use' };

// This text is a copy of section 28 of mvp.txt.
const items: [string, string][] = [
  [
    '28.1',
    '[LEGAL ENTITY NAME] supplies an online platform. It is not the employer, agent, seller or buyer in a user transaction, unless the terms say so.',
  ],
  ['28.2', 'Users and organisations make their own agreements.'],
  [
    '28.3',
    'The platform can do limited checks, for example of email, phone or business registration. A check or badge is not a guarantee or a recommendation.',
  ],
  [
    '28.4',
    'The platform does not promise that a post, profile or result is true, legal or successful.',
  ],
  ['28.5', 'Each user must do their own due diligence before a transaction.'],
  ['28.6', 'Users are responsible for their content, contracts, taxes and legal duties.'],
  [
    '28.7',
    'To the extent that law permits, the platform is not liable for losses that users cause.',
  ],
  ['28.8', 'These terms do not remove rights or duties that law does not let us remove.'],
  ['28.9', 'The platform can remove content or accounts. Users can appeal.'],
  ['28.10', 'Plans are yearly. The checkout page shows price, renewal and refund rules.'],
  [
    '28.11',
    "A user accepts liability for claims that result from that user's violation, where law permits.",
  ],
  ['28.12', 'Governing law and courts: [TO BE COMPLETED FOR EACH COUNTRY].'],
  ['28.13', 'Contact and grievance officer: [NAME, EMAIL, ADDRESS].'],
];

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of use"
      intro="This text is the agreement between you and the platform."
      draftIntro="This draft explains the agreement between you and the platform. Text in [BRACKETS] is not complete."
      items={items}
    />
  );
}
