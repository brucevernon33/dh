import type { Metadata } from 'next';
import { AuthFrame } from '@/components/auth-frame';
import { orNotFound, serverApi } from '@/lib/api';
import { formatLastDay } from '@/lib/text';
import { ConsentPanel } from '../../[token]/consent-panel';

export const metadata: Metadata = {
  title: 'Your consent',
  robots: { index: false, follow: false },
};

/** The person in an opportunity uses this page without an account (rules 5.4 to 5.6). */
export default async function OpportunityConsentPage({
  params,
}: PageProps<'/consent/opportunity/[token]'>) {
  const { token } = await params;
  const view = await orNotFound((await serverApi()).opportunityConsent.get(token));
  return (
    <AuthFrame
      title={view.title}
      intro={`${view.authorName} wants to recommend you with this text.`}
    >
      <p className="mb-6 whitespace-pre-line [overflow-wrap:anywhere]">{view.description}</p>
      <ConsentPanel token={token} initial={view} lastDay={formatLastDay(view.endsAt)} />
    </AuthFrame>
  );
}
