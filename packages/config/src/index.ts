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

const providerName = z.enum(['none', 'test', 'stripe', 'razorpay']);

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
  /** The address and the key of Meilisearch. Without an address, the database does the search. */
  searchIndex: () => ({
    SEARCH_URL: z.url({ protocol: /^https?$/ }).optional(),
    SEARCH_KEY: z.string().min(1).optional(),
  }),
  /** The address and the secret of the market service. Without an address, Mercur gets no copy. */
  market: () => ({
    MARKET_URL: z.url({ protocol: /^https?$/ }).optional(),
    MARKET_SECRET: z
      .string()
      .refine((text) => /^whsec_[A-Za-z0-9+/]{43}=$/.test(text), {
        message: 'expected whsec_ and 32 bytes as base64',
      })
      .optional(),
  }),
  /** The keys of the AI providers. A superadmin can select each provider that has a key. */
  aiKeys: () => {
    const key = z.string().min(1).optional();
    return {
      AI_ANTHROPIC_KEY: key,
      AI_OPENAI_KEY: key,
      AI_GROQ_KEY: key,
      AI_AZURE_KEY: key,
      AI_BEDROCK_KEY: key,
      AI_CUSTOM_KEY: key,
    };
  },
  /** The payment provider of all countries, and of a different one in some countries (rule 24.1). */
  payments: () => {
    const key = z.string().min(1).optional();
    return {
      PAYMENT_PROVIDER: providerName.default('none'),
      /** For example `IN=razorpay,GB=stripe`. */
      PAYMENT_COUNTRIES: z
        .string()
        .default('')
        .transform((text) =>
          Object.fromEntries(
            text
              .split(',')
              .filter((item) => item.trim() !== '')
              .map((item) => item.split('=').map((part) => part.trim())),
          ),
        )
        .pipe(z.record(z.string().regex(/^[A-Z]{2}$/), providerName)),
      STRIPE_SECRET_KEY: key,
      STRIPE_WEBHOOK_SECRET: key,
      RAZORPAY_KEY_ID: key,
      RAZORPAY_KEY_SECRET: key,
      RAZORPAY_WEBHOOK_SECRET: key,
    };
  },
  nodeEnv: () => z.enum(['development', 'test', 'production']).default('development'),
  logLevel: () =>
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
};

/**
 * Tells if the production rules apply. A host can forget NODE_ENV. Thus, an address that is not
 * local also needs the production rules.
 */
export const isPublic = (env: { NODE_ENV: string; APP_URL: string }): boolean =>
  env.NODE_ENV === 'production' ||
  !/^(localhost|.+\.localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(new URL(env.APP_URL).hostname);

/** A public index without its own key lets each person read and change it. */
export const isSearchSafe = (env: {
  NODE_ENV: string;
  APP_URL: string;
  SEARCH_URL?: string | undefined;
  SEARCH_KEY?: string | undefined;
}): boolean =>
  !isPublic(env) ||
  env.SEARCH_URL === undefined ||
  (env.SEARCH_KEY !== undefined && env.SEARCH_KEY !== 'meili_local_master_key');

const LOCAL_MARKET_SECRET = 'whsec_bG9jYWwtb25seS1tYXJrZXQtc2VjcmV0LTAwMDAwMDE=';

/** A market needs a secret. The secret of the examples is not safe in production. */
export const isMarketSafe = (env: {
  NODE_ENV: string;
  APP_URL: string;
  MARKET_URL?: string | undefined;
  MARKET_SECRET?: string | undefined;
}): boolean =>
  env.MARKET_URL === undefined ||
  (env.MARKET_SECRET !== undefined &&
    !(isPublic(env) && env.MARKET_SECRET === LOCAL_MARKET_SECRET));

type PaymentEnv = {
  NODE_ENV: string;
  APP_URL: string;
  PAYMENT_PROVIDER: z.infer<typeof providerName>;
  PAYMENT_COUNTRIES: Record<string, z.infer<typeof providerName>>;
  STRIPE_SECRET_KEY?: string | undefined;
  STRIPE_WEBHOOK_SECRET?: string | undefined;
  RAZORPAY_KEY_ID?: string | undefined;
  RAZORPAY_KEY_SECRET?: string | undefined;
  RAZORPAY_WEBHOOK_SECRET?: string | undefined;
};

/** Refuses a provider without its keys, a test payment in production and true money on a local address. */
export function checkPayments(env: PaymentEnv, context: z.RefinementCtx): void {
  const refuse = (name: string, message: string) =>
    context.addIssue({ code: 'custom', path: [name], message });
  const used = new Set([env.PAYMENT_PROVIDER, ...Object.values(env.PAYMENT_COUNTRIES)]);
  if (used.has('test') && isPublic(env)) {
    const name = env.PAYMENT_PROVIDER === 'test' ? 'PAYMENT_PROVIDER' : 'PAYMENT_COUNTRIES';
    refuse(name, 'production must not use the test provider');
  }
  const names = {
    stripe: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
    razorpay: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
  } as const;
  for (const provider of ['stripe', 'razorpay'] as const) {
    if (!used.has(provider)) continue;
    for (const name of names[provider])
      if (!env[name]) refuse(name, `${provider} needs this value`);
  }
  if (isPublic(env)) return;
  for (const name of ['STRIPE_SECRET_KEY', 'RAZORPAY_KEY_ID'] as const) {
    if (/^(sk|rk|rzp)_live_/.test(env[name] ?? '')) {
      refuse(name, 'a local address must not use a live key');
    }
  }
}

/** The settings of the providers, for `money.createProviders`. */
export const readPayments = (env: PaymentEnv) => ({
  standard: env.PAYMENT_PROVIDER,
  countries: env.PAYMENT_COUNTRIES,
  stripe:
    env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET
      ? { secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET }
      : undefined,
  razorpay:
    env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET
      ? {
          keyId: env.RAZORPAY_KEY_ID,
          keySecret: env.RAZORPAY_KEY_SECRET,
          webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
        }
      : undefined,
});
