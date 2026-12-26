import { envText, isPublic, isSearchSafe, loadEnv } from '@dh/config';
import { z } from 'zod';

const LOCAL_SECRET = /local-only|replace-this/i;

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
    SMS_ADAPTER: z.enum(['none', 'console']).default('none'),
    /** `test` blocks two groups of test addresses. A true service comes later. */
    NETWORK_CHECK: z.enum(['none', 'test']).default('none'),
    ...envText.searchIndex(),
    ...envText.aiKeys(),
    /** `test` moves no money. Stripe and Razorpay come later (task 13). */
    PAYMENT_PROVIDER: z.enum(['none', 'test']).default('none'),
  })
  .superRefine((env, context) => {
    if (!isPublic(env)) return;
    const refuse = (name: string, message: string) =>
      context.addIssue({ code: 'custom', path: [name], message });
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
    if (env.PAYMENT_PROVIDER === 'test') {
      refuse('PAYMENT_PROVIDER', 'production must not use the test provider');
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

export type ApiEnv = z.output<typeof apiEnv>;

export const loadApiEnv = (source?: Record<string, string | undefined>): ApiEnv =>
  loadEnv(apiEnv, source);
