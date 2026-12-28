import type { SmsSender } from '@dh/core';

/** For development only. `env.ts` refuses it in production, because the log shows the code. */
export const consoleSms: SmsSender = {
  send: async ({ to, text }) => console.info(`[SMS to ${to}] ${text}`),
};

/** Without an SMS provider, a phone check gives an error. */
export const noSms: SmsSender = {
  send: async () => {
    throw new Error('No SMS provider is set.');
  },
};

export type TwilioKeys = {
  accountSid: string;
  /** The SID of an API key. */
  keySid: string;
  keySecret: string;
  /** A phone number, a sender name or the SID of a messaging service (`MG...`). */
  sender: string;
};

/** Sends a text with Twilio. An error has no phone number and no code, because it goes to the log. */
export const createTwilioSms = (
  { accountSid, keySid, keySecret, sender }: TwilioKeys,
  fetcher: (url: string, init: RequestInit) => Promise<Response> = fetch,
): SmsSender => ({
  send: async ({ to, text }) => {
    const senderField = /^MG[0-9a-f]{32}$/i.test(sender) ? 'MessagingServiceSid' : 'From';
    const response = await fetcher(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${keySid}:${keySecret}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: to, Body: text, [senderField]: sender }).toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (response.ok) return;
    const answer: unknown = await response.json().catch(() => null);
    const code = answer && typeof answer === 'object' && 'code' in answer ? answer.code : null;
    throw new Error(
      `Twilio answered ${response.status} (${typeof code === 'number' ? code : 'no code'}).`,
    );
  },
});
