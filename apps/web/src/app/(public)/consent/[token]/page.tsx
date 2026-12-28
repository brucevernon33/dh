import type { Metadata } from 'next';
import { AuthFrame } from '@/components/auth-frame';
import { orNotFound, serverApi } from '@/lib/api';
import { formatDate } from '@/lib/text';
import { ConsentPanel } from './consent-panel';

export const metadata: Metadata = {
  title: 'Your consent',
  robots: { index: false, follow: false },
};

/** A referred person uses this page without an account. */
export default async function ConsentPage({ params }: PageProps<'/consent/[token]'>) {
  const { token } = await params;
  const view = await orNotFound((await serverApi()).consent.get(token));
  return (
    <AuthFrame
      title={view.need.title}
      intro={`${view.referrerName} thinks that this need of ${view.need.requesterName} fits you.`}
    >
      <p className="mb-6 whitespace-pre-line [overflow-wrap:anywhere]">{view.need.description}</p>
      <ConsentPanel token={token} initial={view} lastDay={formatDate(view.expiresAt)} />
    </AuthFrame>
  );
}
