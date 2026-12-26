import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PageHead, Panel, Section } from '@/components/page-head';
import { orNotFound, requireMe, serverApi } from '@/lib/api';
import { NeedForm } from '../../need-form';

export const metadata: Metadata = { title: 'Edit a need' };

export default async function EditNeedPage({ params }: PageProps<'/needs/[id]/edit'>) {
  const me = await requireMe();
  const api = await serverApi();
  const need = await orNotFound(api.needs.get((await params).id));
  if (!need.permissions.edit) redirect(`/needs/${need.id}`);
  const countries = (await api.countries()).data;
  return (
    <>
      <PageHead title="Edit a need" />
      <Panel>
        <Section
          id="need"
          title="What you look for"
          intro="You can change a need only while it is a draft."
        >
          <NeedForm
            need={need}
            countries={countries}
            countryCode={me.user.countryCode}
            organisations={[]}
          />
        </Section>
      </Panel>
    </>
  );
}
