import { expect, it } from 'vitest';
import { loadApiEnv, readTwilio } from '../src/env.ts';
import { createTwilioSms } from '../src/messages.ts';

const keys = { accountSid: 'AC1', keySid: 'SK1', keySecret: 'secret', sender: '+15550001111' };
const message = { to: '+919800000001', text: '123456 is your code.' };
function sender(status: number, answer: unknown, change = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const sms = createTwilioSms({ ...keys, ...change }, async (url, init) => {
    calls.push({ url, init });
    return Response.json(answer, { status });
  });
  return { calls, sms };
}
const fields = (init?: RequestInit) =>
  Object.fromEntries(new URLSearchParams(String(init?.body ?? '')));

it('sends a text with Twilio', async () => {
  const { calls, sms } = sender(201, { status: 'queued' });
  await sms.send(message);
  expect(calls[0]?.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json');
  expect(calls[0]?.init).toMatchObject({
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from('SK1:secret').toString('base64')}` },
  });
  expect(fields(calls[0]?.init)).toEqual({
    To: message.to,
    Body: message.text,
    From: '+15550001111',
  });
});

it('uses a messaging service as the sender', async () => {
  const service = `MG${'0a'.repeat(16)}`;
  const { calls, sms } = sender(201, {}, { sender: service });
  await sms.send(message);
  expect(fields(calls[0]?.init)).toMatchObject({ MessagingServiceSid: service });
  expect(fields(calls[0]?.init)).not.toHaveProperty('From');
});

it('shows no phone number and no code in an error', async () => {
  const { sms } = sender(400, { code: 21614, message: `The number ${message.to} is not valid.` });
  await expect(sms.send(message)).rejects.toThrow(/^Twilio answered 400 \(21614\)\.$/);
});

it('needs all the values of Twilio', () => {
  const local = {
    APP_URL: 'http://localhost:3000',
    DATABASE_URL: 'postgres://dh_app:secret@localhost:5432/dh',
    BETTER_AUTH_SECRET: 'local-only-secret-replace-this-value-0123456789',
    CONTACT_DATA_KEY: Buffer.from('local-only-contact-data-key-0001').toString('base64'),
    SMTP_URL: 'smtp://localhost:1025',
    MAIL_FROM: 'DH <no-reply@dh.localhost>',
  };
  const twilio = {
    SMS_ADAPTER: 'twilio',
    TWILIO_ACCOUNT_SID: 'AC1',
    TWILIO_KEY_SID: 'SK1',
    TWILIO_KEY_SECRET: 'secret',
    TWILIO_SENDER: '+15550001111',
  };
  expect(readTwilio(loadApiEnv({ ...local, ...twilio }))).toEqual(keys);
  expect(readTwilio(loadApiEnv({ ...local, TWILIO_ACCOUNT_SID: '' }))).toBeNull();
  expect(() => loadApiEnv({ ...local, ...twilio, TWILIO_SENDER: '' })).toThrow('TWILIO_SENDER');
});
