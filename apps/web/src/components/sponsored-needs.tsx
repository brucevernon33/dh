import type { SponsoredNeed } from '@dh/api/client';
import { NeedList } from './need-list';
import { Panel } from './page-head';

/** The promoted needs of this hour (rule 13.1). The label tells that a person paid for them. */
export function SponsoredNeeds({ items }: { items: SponsoredNeed[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="sponsored" className="my-10">
      <h2 id="sponsored" className="mb-3 text-2xl leading-tight">
        Sponsored
      </h2>
      <Panel>
        <NeedList needs={items.map(({ need }) => need)} />
      </Panel>
    </section>
  );
}
