import { z } from 'zod';

type EnvSource = Record<string, string | undefined>;

export class EnvError extends Error {
  override readonly name = 'EnvError';
}

/**
 * Reads the environment with a Zod schema.
 * The error message contains variable names and reasons. It never contains values.
 */
export function loadEnv<Schema extends z.ZodType>(
  schema: Schema,
  source: EnvSource = process.env,
): z.output<Schema> {
  // An empty variable in a .env file has the same meaning as a missing variable.
  const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = schema.safeParse(present);
  if (result.success) return result.data;
  const problems = result.error.issues.map(
    (issue) => `- ${issue.path.join('.') || '(environment)'}: ${describe(issue)}`,
  );
  throw new EnvError(`The environment is not correct:\n${problems.join('\n')}`);
}

/** A custom message is safe because we write it. A Zod message can contain the value. */
function describe(issue: z.core.$ZodIssue): string {
  if (issue.code === 'custom') return issue.message;
  if (issue.code === 'invalid_type') return `expected ${issue.expected}`;
  return issue.code;
}

/** Zod types for environment text. */
export const envText = {
  port: (fallback: number) => z.coerce.number().int().min(1).max(65535).default(fallback),
  list: (fallback = '') =>
    z
      .string()
      .default(fallback)
      .transform((text) =>
        text
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      ),
  postgresUrl: () => z.url({ protocol: /^postgres(ql)?$/, hostname: /.+/ }),
  /** 32 bytes as base64, for AES-256. */
  key256: () =>
    z.string().refine((text) => /^[A-Za-z0-9+/]{43}=$/.test(text), {
      message: 'expected 32 bytes as base64 (openssl rand -base64 32)',
    }),
  webOrigin: () =>
    z.url({ protocol: /^https?$/, hostname: /.+/ }).transform((text) => new URL(text).origin),
  nodeEnv: () => z.enum(['development', 'test', 'production']).default('development'),
  logLevel: () =>
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
};
