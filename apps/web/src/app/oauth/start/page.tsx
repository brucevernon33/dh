import { redirect } from 'next/navigation';
import { getMe } from '@/lib/api';
import { authorizeQuery } from '@/lib/oauth';

/**
 * The OAuth server sends a person here who must sign in first.
 * After sign-in, the same request goes back to the OAuth server, which examines it again.
 */
export default async function OAuthStartPage({ searchParams }: PageProps<'/oauth/start'>) {
  const query = authorizeQuery(await searchParams);
  if (await getMe()) redirect(`/api/auth/oauth2/authorize?${query}`);
  redirect(`/sign-in?next=${encodeURIComponent(`/oauth/start?${query}`)}`);
}
