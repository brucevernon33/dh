import { EnvError, readPayments } from '@dh/config';
import { money } from '@dh/core';
import { createSmtpMailer } from '@dh/core/mail';
import { checkMail, checkTwilio } from '../check-keys.ts';
import { type ApiEnv, loadApiEnv, readTwilio } from '../env.ts';

/** Tests the keys of the environment. It sends no message and moves no money. */
function readEnv(): ApiEnv {
  try {
    return loadApiEnv();
  } catch (error) {
    if (!(error instanceof EnvError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
const env = readEnv();
const mailer = createSmtpMailer(env.SMTP_URL, env.MAIL_FROM);
const twilio = readTwilio(env);
const { standard, countries, stripe, razorpay } = readPayments(env);
const used = new Set([standard, ...Object.values(countries)]);
const off = (name: string, text: string): money.KeyCheck => ({ name, state: 'warning', text });

const checks = (
  await Promise.all([
    checkMail(mailer.verify),
    used.has('stripe') && stripe ? money.checkStripeKeys(stripe, env.APP_URL) : [],
    used.has('razorpay') && razorpay ? money.checkRazorpayKeys(razorpay, env.APP_URL) : [],
    [...used].every((name) => name === 'none')
      ? off('Payments', 'Off. Nobody can buy a plan. Set PAYMENT_PROVIDER.')
      : [],
    twilio
      ? checkTwilio(twilio)
      : off('Phone checks', 'Off. Nobody can add an agent. Set SMS_ADAPTER.'),
  ])
).flat();
mailer.close();

const labels = { ok: 'OK     ', warning: 'WARNING', error: 'ERROR  ' };
for (const { name, state, text } of checks) console.log(`${labels[state]} ${name}: ${text}`);
if (checks.some(({ state }) => state === 'error')) process.exitCode = 1;
