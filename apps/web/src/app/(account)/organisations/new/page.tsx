import type { Metadata } from 'next';
import { PageHead, Panel, Section } from '@/components/page-head';
import { requireMe, serverApi } from '@/lib/api';
import { NewOrganisationForm } from './new-form';

export const metadata: Metadata = { title: 'Add an organisation' };

export default async function NewOrganisationPage() {
  const me = await requireMe();
  const countries = (await (await serverApi()).countries()).data;
  return (
    <>
      <PageHead title="Add an organisation" />
      <Panel>
        <Section
          id="company"
          title="Company data"
          intro="You become the owner. We examine the registration and tax numbers later, before the organisation can buy or sell."
        >
          <NewOrganisationForm countries={countries} countryCode={me.user.countryCode} />
        </Section>
      </Panel>
    </>
  );
}
