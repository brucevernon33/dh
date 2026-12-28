import { expect, it } from 'vitest';
import { checkMail, checkTwilio } from '../src/check-keys.ts';

const keys = { accountSid: 'AC1', keySid: 'SK1', keySecret: 'secret', sender: '+15550001111' };
const answer = (status: number) => {
  const urls: string[] = [];
  const fetcher = async (url: string) => {
    urls.push(url);
    return Response.json({}, { status });
  };
  return { urls, fetcher };
};

it('reads the messages of Twilio and sends nothing', async () => {
  const { urls, fetcher } = answer(200);
  expect(await checkTwilio(keys, fetcher)).toMatchObject({ state: 'ok' });
  expect(urls).toEqual(['https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json?PageSize=1']);
});

it('refuses wrong keys of Twilio', async () => {
  const check = await checkTwilio(keys, answer(401).fetcher);
  expect(check).toMatchObject({ state: 'error', text: expect.stringContaining('401') });
});

it('gives a warning if the key of Twilio can only send', async () => {
  expect(await checkTwilio(keys, answer(403).fetcher)).toMatchObject({ state: 'warning' });
});

it('accepts a mail server that permits the sign-in', async () => {
  expect(await checkMail(async () => {})).toMatchObject({ state: 'ok' });
});

it('shows the code of a mail error, and not its text', async () => {
  const error = Object.assign(new Error('user@example.com is refused'), { code: 'EAUTH' });
  const check = await checkMail(() => Promise.reject(error));
  expect(check).toMatchObject({ state: 'error', text: expect.stringContaining('EAUTH') });
  expect(check.text).not.toContain('user@example.com');
});
