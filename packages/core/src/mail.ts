import nodemailer from 'nodemailer';
import type { Mailer } from './identity/messages.ts';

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
