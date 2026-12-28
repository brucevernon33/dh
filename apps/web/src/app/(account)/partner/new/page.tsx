import type { Metadata } from 'next';
import { PageHead, Panel, Section } from '@/components/page-head';
import { requireMe } from '@/lib/api';
import { NewPartnerForm } from './new-form';

export const metadata: Metadata = { title: 'Ask for partner access' };

export default async function NewPartnerPage() {
  await requireMe();
  return (
    <>
      <PageHead title="Ask for partner access" />
      <Panel>
        <Section
          id="partner"
          title="Your product"
          intro="An administrator examines each request. You get an email with the decision."
        >
          <NewPartnerForm />
        </Section>
      </Panel>
    </>
  );
}
