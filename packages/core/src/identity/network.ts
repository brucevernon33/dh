import { isIPv6 } from 'node:net';
import { contactData, type Db } from '@dh/db';
import { sql } from 'drizzle-orm';
import { type SafeError, safeError } from '../safe-error.ts';

export type NetworkCheck = {
  /** Throws an error if the service does not answer. The sign-up then waits for a person. */
  check(ip: string): Promise<'clear' | 'blocked'>;
};

/** A maximum of five accounts from one address (rule 21.4.2). */
const MAX_ACCOUNTS = 5;
const MILLISECONDS = 3000;

/** Does no check. The limit of the accounts operates without a service. */
export const createNoNetworkCheck = (): NetworkCheck => ({ check: async () => 'clear' });

/** For local work and tests. It uses two groups of addresses that no true network has. */
export const createTestNetworkCheck = (): NetworkCheck => ({
  async check(ip) {
    if (ip.startsWith('198.51.100.')) throw new Error('The network check did not answer.');
    return ip.startsWith('203.0.113.') ? 'blocked' : 'clear';
  },
});

/** One home or office usually has all addresses of an IPv6 network with 64 bits. */
function networkOf(ip: string): string {
  if (!isIPv6(ip)) return ip;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const middle = tail === undefined ? 0 : Math.max(0, 8 - start.length - end.length);
  const groups = [...start, ...Array<string>(middle).fill('0'), ...end];
  return groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(':');
}
export const ipKey = (ip: string): string => contactData.hash(`sign-up:${networkOf(ip.trim())}`);

type Options = {
  db: Db;
  rateLimit: boolean;
  network: NetworkCheck;
  log: (level: 'error' | 'warn', message: string, error?: SafeError) => void;
};

async function examine({ network, log }: Options, ip: string | null) {
  if (ip === null) return 'unknown' as const;
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The network check is too slow.')), MILLISECONDS);
    });
    return await Promise.race([network.check(ip), late]);
  } catch (error) {
    log('error', 'The network check did not answer. The sign-up waits.', safeError(error));
    return 'unknown' as const;
  } finally {
    clearTimeout(timer);
  }
}

/** Examines the network of a sign-up before the account exists. */
export async function reserveSignUp(
  options: Options,
  input: { email: string; ip: string | null; manualCheck: boolean },
): Promise<'permitted' | 'blocked' | 'full'> {
  const network = await examine(options, input.ip);
  if (network === 'blocked' && !input.manualCheck) return 'blocked';
  const email = contactData.encryptForLookup('users.email', input.email.toLowerCase());
  const { rows } = await options.db.execute<{ permitted: boolean }>(
    sql`select app.reserve_sign_up(${email}, ${input.ip === null ? null : ipKey(input.ip)},
      ${network}, ${network !== 'clear'}, ${options.rateLimit ? MAX_ACCOUNTS : null}) as permitted`,
  );
  return rows[0]?.permitted ? 'permitted' : 'full';
}
