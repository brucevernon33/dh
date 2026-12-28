import type { SmsSender } from '@dh/core';

/** For development only. `env.ts` refuses it in production, because the log shows the code. */
export const consoleSms: SmsSender = {
  send: async ({ to, text }) => console.info(`[SMS to ${to}] ${text}`),
};

/** Until the owner selects an SMS provider, a phone check gives an error. */
export const noSms: SmsSender = {
  send: async () => {
    throw new Error('No SMS provider is set.');
  },
};
