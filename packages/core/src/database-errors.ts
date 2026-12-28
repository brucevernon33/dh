/** Drizzle puts the PostgreSQL error in `cause`. */
export const isUniqueViolation = (error: unknown, constraint: string) =>
  violates(error, '23505', constraint);
export const isCheckViolation = (error: unknown, constraint: string) =>
  violates(error, '23514', constraint);

function violates(error: unknown, code: string, constraint: string): boolean {
  const cause = (error as { cause?: { code?: unknown; constraint?: unknown } } | null)?.cause;
  return cause?.code === code && cause.constraint === constraint;
}
