'use client';

import { ApiError, createApiClient } from '@dh/api/client';

export const api = createApiClient();

export function apiMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Try again.';
  switch (error.code) {
    case 'NETWORK_ERROR':
      return 'The server did not respond. Check your connection and try again.';
    case 'UNAUTHENTICATED':
      return 'Your session ended. Sign in again.';
    case 'STRONG_FACTOR_REQUIRED':
      return 'Sign in with your code or passkey to do this.';
    case 'FORBIDDEN':
      return 'Your role does not permit this action.';
    case 'NOT_FOUND':
      return 'We cannot find this record. Load the page again.';
    case 'LAST_SUPERADMIN':
      return 'This person is the last global superadmin. Grant the role to another person first.';
    case 'PLAN_REQUIRED':
      return 'A yearly plan is necessary for this. Select "Plan" in the menu of your account.';
    case 'TOO_MANY_REQUESTS':
    case 'VALIDATION_FAILED':
    case 'CONFLICT':
      return error.message;
    default:
      return `Something went wrong on our side. Try again.${error.requestId ? ` Reference: ${error.requestId}` : ''}`;
  }
}
