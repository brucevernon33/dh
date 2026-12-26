import type { Mailer, SmsSender } from '@dh/core';
import nodemailer from 'nodemailer';

export function createSmtpMailer(url: string, from: string): Mailer & { close(): void } {
  const transport = nodemailer.createTransport({
    url,
    connectionTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    send: async (email) => void (await transport.sendMail({ from, ...email })),
    close: () => transport.close(),
  };
}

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
