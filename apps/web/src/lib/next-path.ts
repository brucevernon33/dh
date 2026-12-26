const BASE = 'http://internal.invalid';

/**
 * Accepts only a path on this site. All other values give the fallback.
 * This prevents an open redirect after sign-in.
 */
export function safeNextPath(value: unknown, fallback = '/home'): string {
  if (typeof value !== 'string' || !value.startsWith('/')) return fallback;
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return fallback;
  }
  const path = `${url.pathname}${url.search}${url.hash}`;
  // The parser can change "/.//host" to "//host", thus examine the result also.
  if (url.origin !== BASE || /^\/[/\\]/.test(path)) return fallback;
  if (/^\/api(\/|$)/i.test(url.pathname)) return fallback;
  return path;
}

export function withNext(path: string, next: string): string {
  return next === '/home' ? path : `${path}?next=${encodeURIComponent(next)}`;
}
