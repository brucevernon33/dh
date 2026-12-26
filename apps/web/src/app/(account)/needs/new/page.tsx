import type { Metadata } from 'next';
import { PageHead, Panel } from '@/components/page-head';
import { requireMe, searchData, serverApi } from '@/lib/api';
import { NewNeed } from './new-need';

export const metadata: Metadata = { title: 'Post a need' };

export default async function NewNeedPage() {
  const me = await requireMe();
  const api = await serverApi();
  const [data, assistant, organisations] = await Promise.all([
    searchData(),
    api.assistant.status(),
    api.organisations.list({ limit: 100 }),
  ]);
  const canPost = organisations.data.filter(({ memberRole }) =>
    ['owner', 'admin', 'poster'].includes(memberRole),
  );
  return (
    <>
      <PageHead title="Post a need" />
      <Panel>
        <NewNeed
          {...data}
          hasAssistant={assistant.data.available}
          countryCode={me.user.countryCode}
          organisations={canPost.map(({ id, name }) => ({ id, name }))}
        />
      </Panel>
    </>
  );
}
