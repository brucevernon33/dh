/**
 * The address that the browser opens for a payment. The page of the test provider is a part of this
 * site. Thus, the browser stays on its present address, which can be different from `APP_URL`.
 */
export function paymentPage(url: string): string {
  const { pathname } = new URL(url);
  return pathname.startsWith('/checkout/test/') ? pathname : url;
}
