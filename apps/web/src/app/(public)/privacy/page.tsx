import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal-page';

export const metadata: Metadata = { title: 'Privacy policy' };

// This text is a copy of section 29 of mvp.txt.
const items: [string, string][] = [
  ['29.1', 'Controller: [LEGAL ENTITY NAME AND CONTACT] for each country.'],
  [
    '29.2',
    'Data we collect: account, identity, organisation, post, referral, payment status, device, IP address and usage data.',
  ],
  ['29.3', 'Payment providers process card data. We do not keep it.'],
  [
    '29.4',
    'Purposes: to supply the service, process payments, prevent fraud, obey law and, with consent, send marketing.',
  ],
  [
    '29.5',
    'Data can come from you, a referrer, your organisation or a website that you give to us.',
  ],
  [
    '29.6',
    'We share data with approved buyers after consent, payment and AI providers, hosting providers, the country partner and authorities when law requires it.',
  ],
  ['29.7', 'Data can go to a different country with the legal protection that is necessary.'],
  ['29.8', 'We keep data only as long as necessary. Retention periods: [TO BE COMPLETED].'],
  [
    '29.9',
    'You can ask to see, correct, delete or export your data, and remove consent. You can complain to the data protection authority.',
  ],
  ['29.10', 'The platform is for persons 18 years old or more.'],
  ['29.11', 'We tell you about important changes to this policy.'],
  ['29.12', 'We use cookies that are necessary. Other cookies need consent where law requires it.'],
];

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      intro="This text explains which data the platform uses and why."
      draftIntro="This draft explains which data the platform uses and why. Text in [BRACKETS] is not complete."
      items={items}
    />
  );
}
