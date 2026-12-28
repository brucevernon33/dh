import { checkPayments, envText, isPublic, isSearchSafe, loadEnv } from '@dh/config';
import { z } from 'zod';
import type { TwilioKeys } from './messages.ts';

const LOCAL_SECRET = /local-only|replace-this/i;

/** An empty value in a file of settings means: not set. */
const optional = z
  .string()
  .optional()
  .transform((value) => value || undefined);
const TWILIO = [
  'TWILIO_ACCOUNT_SID',
  'TWILIO_KEY_SID',
  'TWILIO_KEY_SECRET',
  'TWILIO_SENDER',
] as const;

const apiEnv = z
  .object({
    NODE_ENV: envText.nodeEnv(),
    LOG_LEVEL: envText.logLevel(),
    APP_NAME: z.string().min(1).max(50).default('Throughline'),
    APP_URL: envText.webOrigin(),
    TRUSTED_ORIGINS: envText.list().pipe(z.array(envText.webOrigin())),
    TRUSTED_PROXIES: envText.list(),
    API_PORT: envText.port(4000),
    DATABASE_URL: envText.postgresUrl(),
    BETTER_AUTH_SECRET: z.string().min(32),
    CONTACT_DATA_KEY: envText.key256(),
    AUTH_RATE_LIMIT: z.enum(['on', 'off']).default('on'),
    SMTP_URL: z.url({ protocol: /^smtps?$/ }),
    MAIL_FROM: z.string().min(3),
    SMS_ADAPTER: z.enum(['none', 'console', 'twilio']).default('none'),
    TWILIO_ACCOUNT_SID: optional,
    TWILIO_KEY_SID: optional,
    TWILIO_KEY_SECRET: optional,
    TWILIO_SENDER: optional,
    /** `test` blocks two groups of test addresses. A true service comes later. */
    NETWORK_CHECK: z.enum(['none', 'test']).default('none'),
    CACHE_SECONDS: z.coerce.number().int().min(0).max(300).default(30),
    MAX_ACTIVE_REQUESTS: z.coerce.number().int().min(10).max(10_000).default(100),
    METRICS_TOKEN: optional.refine((value) => !value || value.length >= 32, {
      message: 'expected 32 characters or more (openssl rand -hex 32)',
    }),
    ...envText.searchIndex(),
    ...envText.aiKeys(),
    ...envText.payments(),
  })
  .superRefine((env, context) => {
    checkPayments(env, context);
    const refuse = (name: string, message: string) =>
      context.addIssue({ code: 'custom', path: [name], message });
    if (env.SMS_ADAPTER === 'twilio') {
      for (const name of TWILIO) if (!env[name]) refuse(name, 'twilio needs this value');
    }
    if (!isPublic(env)) return;
    if (LOCAL_SECRET.test(env.BETTER_AUTH_SECRET)) {
      refuse('BETTER_AUTH_SECRET', 'production needs its own secret');
    }
    if (LOCAL_SECRET.test(Buffer.from(env.CONTACT_DATA_KEY, 'base64').toString('latin1'))) {
      refuse('CONTACT_DATA_KEY', 'production needs its own key');
    }
    if (env.AUTH_RATE_LIMIT === 'off') refuse('AUTH_RATE_LIMIT', 'production needs the limits');
    if (env.SMS_ADAPTER === 'console') {
      refuse('SMS_ADAPTER', 'production must not write codes to the log');
    }
    if (!isSearchSafe(env)) refuse('SEARCH_KEY', 'production needs its own key');
    if (env.NETWORK_CHECK === 'test') {
      refuse('NETWORK_CHECK', 'production must not use the test check');
    }
    for (const name of ['APP_URL', 'TRUSTED_ORIGINS'] as const) {
      if ([env[name]].flat().some((origin) => !origin.startsWith('https://'))) {
        refuse(name, 'production needs https');
      }
    }
  })
  .transform((env) => ({
    ...env,
    trustedOrigins: [...new Set([env.APP_URL, ...env.TRUSTED_ORIGINS])],
    rateLimit: env.AUTH_RATE_LIMIT === 'on',
    isPublic: isPublic(env),
  }));

/** The keys of Twilio, or nothing if a different adapter is active. */
export function readTwilio(env: ApiEnv): TwilioKeys | null {
  const [accountSid, keySid, keySecret, sender] = TWILIO.map((name) => env[name]);
  if (env.SMS_ADAPTER !== 'twilio' || !accountSid || !keySid || !keySecret || !sender) return null;
  return { accountSid, keySid, keySecret, sender };
}

export type ApiEnv = z.output<typeof apiEnv>;

export const loadApiEnv = (source?: Record<string, string | undefined>): ApiEnv =>
  loadEnv(apiEnv, source);
