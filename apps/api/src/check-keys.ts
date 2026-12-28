import type { money } from '@dh/core';
import { createTwilioReader, type TwilioKeys } from './messages.ts';

/** Signs in to the mail server. The text shows no address and no password. */
export async function checkMail(verify: () => Promise<void>): Promise<money.KeyCheck> {
  const name = 'Email';
  try {
    await verify();
    return { name, state: 'ok', text: 'The mail server accepts the sign-in.' };
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'no code';
    return { name, state: 'error', text: `The mail server refused the sign-in (${code}).` };
  }
}

/** Reads one message of the account. It sends nothing. */
export async function checkTwilio(
  keys: TwilioKeys,
  fetcher?: (url: string, init: RequestInit) => Promise<Response>,
): Promise<money.KeyCheck> {
  const name = 'Twilio';
  const status = await createTwilioReader(keys, fetcher)().catch(() => 0);
  if (status >= 200 && status < 300) {
    return { name, state: 'ok', text: 'The key operates. Send one code to your own phone.' };
  }
  if (status === 403) {
    return {
      name,
      state: 'warning',
      text: 'The key cannot read messages. Send one code to your own phone.',
    };
  }
  return { name, state: 'error', text: `Twilio refused the key (${status || 'no answer'}).` };
}
