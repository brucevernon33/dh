const EMAIL = /[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+/g;

export const redactText = (text: string) => text.replace(EMAIL, '[email]');

export type SafeError = {
  name: string;
  message: string;
  code?: string;
  constraint?: string;
  stack?: string;
  cause?: SafeError;
};

/**
 * Makes an error safe for a log. A database error contains the values of the query,
 * for example an email address or a password hash. This function removes them.
 */
export function safeError(error: unknown, depth = 0): SafeError {
  if (!(error instanceof Error)) return { name: typeof error, message: 'Not an Error object' };
  const details = error as Error & { code?: unknown; constraint?: unknown; params?: unknown };
  const isQueryError = 'params' in details;
  const safe: SafeError = {
    name: error.name,
    message: isQueryError ? 'A database query failed.' : redactText(error.message),
  };
  if (typeof details.code === 'string') safe.code = details.code;
  if (typeof details.constraint === 'string') safe.constraint = details.constraint;
  // The first lines of a stack repeat the message. Keep only the positions.
  const positions = error.stack?.split('\n').filter((line) => /^\s+at /.test(line));
  if (positions?.length) safe.stack = positions.slice(0, 12).join('\n');
  if (error.cause !== undefined && depth < 3) safe.cause = safeError(error.cause, depth + 1);
  return safe;
}
