'use client';

import { passkeyClient } from '@better-auth/passkey/client';
import {
  inferAdditionalFields,
  phoneNumberClient,
  twoFactorClient,
} from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

let retryAfterSeconds: number | null = null;

export const authClient = createAuthClient({
  // The browser uses its own origin. The proxy sends /api/* to the API.
  plugins: [
    twoFactorClient(),
    passkeyClient(),
    phoneNumberClient(),
    inferAdditionalFields({
      user: {
        countryCode: { type: 'string', required: true },
        ageConfirmed: { type: 'boolean', required: true },
        manualCheck: { type: 'boolean', required: false },
      },
    }),
  ],
  fetchOptions: {
    onError(context) {
      const value = Number(context.response?.headers.get('x-retry-after'));
      retryAfterSeconds = Number.isFinite(value) && value > 0 ? value : null;
    },
  },
});

export type AuthFailure = {
  code?: string | undefined;
  message?: string | undefined;
  status?: number | undefined;
};

const messages: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'The email address or password is not correct.',
  ACCOUNT_UNAVAILABLE: 'This account is suspended. You cannot sign in.',
  INVALID_PASSWORD: 'The password is not correct.',
  INVALID_CODE: 'The code is not correct. Enter the newest code from your app.',
  INVALID_BACKUP_CODE: 'The backup code is not correct, or you used it before.',
  INVALID_OTP: 'The code is not correct.',
  OTP_EXPIRED: 'The code is too old. Send a new code.',
  OTP_NOT_FOUND: 'There is no active code for this number. Send a new code.',
  TOO_MANY_ATTEMPTS: 'You entered an incorrect code too many times. Send a new code.',
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE:
    'You entered an incorrect code too many times. Sign in again to continue.',
  ACCOUNT_TEMPORARILY_LOCKED: 'There were too many incorrect codes. Try again later.',
  INVALID_TWO_FACTOR_COOKIE: 'This sign-in is too old. Sign in again.',
  INVALID_TOKEN: 'This link is not valid now. Ask for a new link.',
  PASSWORD_TOO_SHORT: 'Use 12 characters or more.',
  PASSWORD_TOO_LONG: 'Use 128 characters or fewer.',
  COUNTRY_NOT_AVAILABLE: 'This country is not open now. Select a different country.',
  NETWORK_NOT_PERMITTED:
    'You cannot sign up through a VPN, a proxy or the Tor network. Stop it and try again, or ask for a manual check.',
  TOO_MANY_ACCOUNTS:
    'This network has the maximum number of new accounts. Use a different network, or contact us.',
  ACCOUNT_WAITS: 'An administrator must examine this account first. You get an email after that.',
  AGE_CONFIRMATION_REQUIRED: 'Confirm that you are 18 years old or more.',
  PHONE_NUMBER_EXIST: 'You cannot use this number. Enter a different number.',
  INVALID_PHONE_NUMBER: 'Enter the number with the country code, for example +91.',
  SESSION_NOT_FRESH: 'Your last sign-in is too old for this change. Sign in again.',
  STRONG_FACTOR_REQUIRED: 'Sign in with your code or passkey before you make this change.',
  AUTH_CANCELLED: 'The passkey window closed. Nothing changed.',
  ERROR_CEREMONY_ABORTED: 'The passkey window closed. Nothing changed.',
  REGISTRATION_CANCELLED: 'The passkey window closed. Nothing changed.',
  PREVIOUSLY_REGISTERED: 'This device already has a passkey for your account.',
  ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED: 'This device already has a passkey for your account.',
  PASSKEY_NOT_FOUND: 'We do not know this passkey. Use your email address and password.',
  AUTHENTICATION_FAILED: 'The passkey did not match. Try again or use your password.',
};

/** Changes an error of Better Auth into a plain message. */
export function authMessage(error: AuthFailure): string {
  if (error.status === 429) {
    if (!retryAfterSeconds) return 'There were too many attempts. Try again in a few minutes.';
    const minutes = Math.ceil(retryAfterSeconds / 60);
    return retryAfterSeconds < 90
      ? `There were too many attempts. Try again in ${Math.ceil(retryAfterSeconds)} seconds.`
      : `There were too many attempts. Try again in ${minutes} minutes.`;
  }
  const known = error.code ? messages[error.code] : undefined;
  if (known) return known;
  if (!error.status) return 'The server did not respond. Check your connection and try again.';
  return 'Something went wrong on our side. Try again.';
}

/** These errors need a new sign-in before the change. */
export function needsNewSignIn(error: AuthFailure): boolean {
  return error.code === 'SESSION_NOT_FRESH' || error.code === 'STRONG_FACTOR_REQUIRED';
}

/** Ends the session and opens sign-in. After sign-in, the user comes back to the path. */
export async function signInAgain(next: string): Promise<void> {
  await authClient.signOut();
  window.location.assign(`/sign-in?next=${encodeURIComponent(next)}`);
}
