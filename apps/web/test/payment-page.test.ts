import { describe, expect, it } from 'vitest';
import { paymentPage } from '@/lib/payment-page';

describe('the address of the payment page', () => {
  it('stays on the present site for a test payment', () => {
    // A forwarded port has a different address than APP_URL.
    expect(paymentPage('http://localhost:3000/checkout/test/01a2')).toBe('/checkout/test/01a2');
  });

  it('does not change the address of a true provider', () => {
    const url = 'https://checkout.stripe.com/c/pay/cs_test_1#abc';
    expect(paymentPage(url)).toBe(url);
  });
});
