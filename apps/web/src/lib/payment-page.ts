/**
 * The address that the browser opens for a payment. The page of the test provider is a part of this
 * site. Thus, the browser stays on its present address, which can be different from `APP_URL`.
 */
export function paymentPage(url: string): string {
  const { pathname } = new URL(url);
  return pathname.startsWith('/checkout/test/') ? pathname : url;
}

/**
 * Opens a different site or a payment page after a form. The form stays locked until the browser
 * leaves. If the browser shows this page again from its memory, the form operates again.
 */
export const leaveTo = (address: string) => () =>
  new Promise<void>((resolve) => {
    window.addEventListener('pageshow', () => resolve(), { once: true });
    window.location.assign(address);
  });
