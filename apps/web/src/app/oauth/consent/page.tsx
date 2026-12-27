import { ApiError, type OAuthClient } from '@dh/api/client';
import { Badge, Notice } from '@dh/ui';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthFrame } from '@/components/auth-frame';
import { one } from '@/components/pager';
import { requireMe, serverApi } from '@/lib/api';
import { scopeText } from '@/lib/text';
import { ConsentForm } from './consent-form';

export const metadata: Metadata = { title: 'Connect an application' };

export default async function OAuthConsentPage({ searchParams }: PageProps<'/oauth/consent'>) {
  const me = await requireMe();
  const query = await searchParams;
  const scopes = (one(query.scope) ?? '').split(' ');
  let client: OAuthClient;
  try {
    client = (await (await serverApi()).connections.describe(one(query.client_id) ?? '-')).data;
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) redirect('/oauth/error');
    throw error;
  }
  const returnTo = URL.parse(one(query.redirect_uri) ?? '')?.host;
  return (
    <AuthFrame
      title={`Connect ${client.clientName}?`}
      intro={
        <>
          {client.partnerName} makes this application. You are signed in as {me.user.email}.
        </>
      }
    >
      {client.mode === 'test' ? (
        <Badge tone="warn" className="mb-5">
          Test application
        </Badge>
      ) : null}
      {client.canConnect ? (
        <>
          <h2 className="font-medium text-lg tracking-normal">It can do this for you</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            {scopeText(scopes).map((text) => (
              <li key={text}>{text}</li>
            ))}
            {scopes.includes('offline_access') ? (
              <li>Stay connected until you remove it on your security page</li>
            ) : null}
          </ul>
          <p className="mt-5 text-muted">
            It cannot pay, change your account or see your password.
            {returnTo ? ` After your answer, you go to ${returnTo}.` : ''}
          </p>
          <ConsentForm />
        </>
      ) : (
        <Notice tone="warn" title="You cannot connect this application">
          <p>
            {client.mode === 'test'
              ? 'This is a test application. Sign in as a test user of this partner.'
              : 'A test user can connect only a test application.'}
          </p>
        </Notice>
      )}
    </AuthFrame>
  );
}
