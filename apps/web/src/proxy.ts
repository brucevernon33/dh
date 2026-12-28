import { type NextRequest, NextResponse } from 'next/server';
import { apiUrl } from '@/lib/env';
import { contentSecurityPolicy } from '@/lib/policy';

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // The OAuth server gives its public documents at `/.well-known`.
  if (/^\/(api|\.well-known)(\/|$)/.test(pathname)) {
    return NextResponse.rewrite(new URL(`${apiUrl()}${pathname}${search}`));
  }

  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString('base64');
  const secure =
    request.nextUrl.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  const policy = contentSecurityPolicy(nonce, {
    development: process.env.NODE_ENV === 'development',
    secure,
  });

  // Next.js reads the nonce from this request header. Pages use x-path for the "next" parameter.
  const headers = new Headers(request.headers);
  headers.set('content-security-policy', policy);
  headers.set('x-path', `${pathname}${search}`);

  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', policy);
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|icon.svg|robots.txt).*)'],
};
