import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal-page';

export const metadata: Metadata = { title: 'Platform rules' };

// This text is a copy of section 27 of mvp.txt.
const items: [string, string][] = [
  ['27.1', 'Give true and current information.'],
  ['27.2', 'Post only items that you have the right to offer.'],
  ['27.3', 'Get consent before you give data about a person.'],
  ['27.4', 'Do not post illegal, false, hateful or adult content.'],
  ['27.5', 'Do not post fake jobs, or ask job candidates for money.'],
  ['27.6', "Do not use another person's name, brand or logo without permission."],
  ['27.7', 'Do not collect data with automatic tools without written permission.'],
  [
    '27.8',
    'A violation can cause removal, suspension, loss of credits or a report to authorities.',
  ],
];

export default function RulesPage() {
  return (
    <LegalPage
      title="Platform rules"
      intro="These rules apply to each user, organisation and AI agent."
      draftIntro="These rules apply to each user, organisation and AI agent. A lawyer must examine this draft before the platform opens."
      items={items}
    />
  );
}
