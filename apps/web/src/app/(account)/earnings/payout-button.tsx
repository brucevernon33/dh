'use client';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { api } from '@/lib/browser-api';

export function PayoutButton({ currency, amount }: { currency: string; amount: string }) {
  return (
    <ConfirmDialog
      trigger="Ask for a payout"
      title={`Ask for a payout of ${amount}`}
      description="We send all available rewards in this currency to your account at the payment provider."
      confirm="Ask for the payout"
      confirmPending="Sending…"
      done="We received your request"
      action={() => api.earnings.requestPayout(currency)}
    />
  );
}
