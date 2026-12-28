import { randomBytes } from 'node:crypto';

const LOCAL_SECRET = 'whsec_bG9jYWwtb25seS1tYXJrZXQtc2VjcmV0LTAwMDAwMDE=';

/** The error has the name of the variable. It never has the value. */
export function readEnv(source: Record<string, string | undefined> = process.env) {
  const databaseUrl = source.MARKET_DATABASE_URL ?? '';
  const secret = source.MARKET_SECRET ?? '';
  if (!/^postgres(ql)?:\/\/.+/.test(databaseUrl)) {
    throw new Error('MARKET_DATABASE_URL must be the address of a PostgreSQL database.');
  }
  // 32 bytes as base64, after the prefix.
  if (!/^whsec_[A-Za-z0-9+/]{43}=$/.test(secret)) {
    throw new Error('MARKET_SECRET must be whsec_ and 32 bytes as base64.');
  }
  if (source.NODE_ENV === 'production' && secret === LOCAL_SECRET) {
    throw new Error('MARKET_SECRET: production needs its own secret.');
  }
  return { databaseUrl, secret, sessionSecret: randomBytes(32).toString('hex') };
}
