import type { Metadata } from 'next';
import { PageHead, Panel, Section } from '@/components/page-head';
import { requireMe, serverApi } from '@/lib/api';
import { NeedForm } from '../need-form';

export const metadata: Metadata = { title: 'Post a need' };

export default async function NewNeedPage() {
  const me = await requireMe();
  const api = await serverApi();
  const [countries, organisations] = await Promise.all([
    api.countries(),
    api.organisations.list({ limit: 100 }),
  ]);
  const canPost = organisations.data.filter(({ memberRole }) =>
    ['owner', 'admin', 'poster'].includes(memberRole),
  );
  return (
    <>
      <PageHead title="Post a need" />
      <Panel>
        <Section
          id="need"
          title="What you look for"
          intro="This makes a draft. You can read it again before you publish it."
        >
          <NeedForm
            countries={countries.data}
            countryCode={me.user.countryCode}
            organisations={canPost.map(({ id, name }) => ({ id, name }))}
          />
        </Section>
      </Panel>
    </>
  );
}
