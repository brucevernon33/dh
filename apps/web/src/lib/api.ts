import 'server-only';
import { type ApiClient, ApiError, createApiClient, type Me } from '@dh/api/client';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { apiUrl } from './env';
import { safeNextPath } from './next-path';
import type { SearchData } from './search';
import { setRequestZone } from './text';

/** The API client for server components. It forwards the cookie of the user. */
export async function serverApi(): Promise<ApiClient> {
  const cookie = (await cookies()).toString();
  return createApiClient({ baseUrl: apiUrl(), headers: cookie ? { cookie } : {} });
}

/** The active countries and their cities, for the filters and the forms. */
export async function searchData(): Promise<SearchData> {
  const api = await serverApi();
  const countries = (await api.countries()).data;
  const places = await Promise.all(countries.map(({ code }) => api.places(code)));
  return { countries, places: places.flatMap(({ data }) => data) };
}

/** The signed-in user, or null. One render makes a maximum of one request. */
export const getMe = cache(async (): Promise<Me | null> => {
  const jar = await cookies();
  if (jar.size === 0) return null;
  try {
    const me = (await (await serverApi()).me()).data;
    setRequestZone(me.user.timeZone);
    return me;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
});

/** Sends a visitor to sign-in, and then back to the same page. The API is the real protection. */
export async function requireMe(): Promise<Me> {
  const me = await getMe();
  if (me) return me;
  const path = safeNextPath((await headers()).get('x-path'));
  redirect(`/sign-in?next=${encodeURIComponent(path)}`);
}

/** Shows the "not found" page for an incorrect id and for a record of a different person. */
export async function orNotFound<T>(result: Promise<{ data: T }>): Promise<T> {
  try {
    return (await result).data;
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 400)) notFound();
    throw error;
  }
}

/** True if the user has a passkey. Null means that the server did not tell us. */
export async function hasPasskey(): Promise<boolean | null> {
  try {
    const response = await fetch(`${apiUrl()}/api/auth/passkey/list-user-passkeys`, {
      headers: { cookie: (await cookies()).toString() },
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const list: unknown = await response.json();
    return Array.isArray(list) && list.length > 0;
  } catch {
    return null;
  }
}
