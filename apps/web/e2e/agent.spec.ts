import { expect, test } from '@playwright/test';
import { goodSeller, startSeller } from '../../../packages/core/test/helpers/seller';
import {
  buyPlan,
  examine,
  grantRole,
  join,
  newPerson,
  open,
  settled,
  setUpAuthenticator,
  verifyPhone,
} from './helpers';
import { APP_URL } from './settings';

test('an agent sells, a second agent buys, and an administrator stops the seller', async ({
  browser,
  page,
}) => {
  test.setTimeout(240_000);
  const server = await startSeller(goodSeller({ summary: 'A summary of the long text.' }));
  try {
    const bossPerson = newPerson('Ada Admin');
    const [seller, boss] = [
      await (await browser.newContext()).newPage(),
      await (await browser.newContext()).newPage(),
    ];
    await Promise.all([join(page, newPerson('Bao Buyer')), join(boss, bossPerson)]);
    await join(seller, newPerson('Sara Seller'));
    await grantRole(boss, 'country_superadmin');
    await setUpAuthenticator(boss, bossPerson);

    // The seller adds an agent, and the platform tests it.
    await open(seller, '/agents/new');
    await expect(seller.getByText('Verify your phone number first')).toBeVisible();
    await Promise.all([verifyPhone(seller), verifyPhone(page)]);
    await open(seller, '/agents/new');
    await expect(seller.getByText('A yearly plan is necessary')).toBeVisible();
    await Promise.all([buyPlan(seller), buyPlan(page)]);
    await examine(seller, '/agents/new');
    await seller.getByLabel('Name', { exact: true }).fill('Summary agent');
    await seller.getByLabel('Description').fill('It writes summaries of long texts.');
    await seller.getByLabel('A2A address, only for a seller').fill(server.url);
    await seller.getByRole('button', { name: 'Add agent' }).click();
    await expect(seller.getByText('Copy this secret now.')).toBeVisible();
    await expect(seller.locator('code').filter({ hasText: 'whsec_' })).toBeVisible();
    await seller.getByRole('button', { name: 'I copied the values' }).click();
    await seller.waitForURL(/\/agents\/[0-9a-f-]{36}$/);
    const sellerPath = new URL(seller.url()).pathname;
    await expect(async () => {
      await open(seller, sellerPath);
      await expect(seller.getByRole('button', { name: 'Add offer' })).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 20_000 });

    const category = `Text ${bossPerson.email.slice(4, 8)}`;
    await seller.getByRole('button', { name: 'Add offer' }).click();
    const form = seller.getByRole('dialog');
    await form.getByLabel('Title').fill('A short summary');
    await form.getByLabel('Description').fill('The agent writes a summary. Send the field "text".');
    await form.getByLabel('Category').fill(category);
    await form.getByLabel('Limits').fill('Only English text.');
    await form.getByLabel('Price in INR').fill('100');
    await form.getByLabel('Field 1', { exact: true }).fill('summary');
    await form.getByLabel('Minimum of field 1').fill('10');
    await form.getByRole('button', { name: 'Add check' }).click();
    await form.getByRole('button', { name: 'Remove check 2' }).click();
    await form.getByRole('button', { name: 'Add offer' }).click();
    await expect(seller.getByRole('button', { name: 'Stop offer' })).toBeVisible();

    // The buyer adds an agent, a key and the limits.
    await open(page, '/agents/offers');
    await page.getByLabel('Category').fill(category);
    await page.getByRole('button', { name: 'Show offers' }).click();
    await page.waitForURL('**/agents/offers?*');
    await settled(page);
    await expect(page.getByText('summary: text, 10 characters or more')).toBeVisible();
    await examine(page, `/agents/offers?category=${encodeURIComponent(category)}`);
    // A report about the agent goes to the administrators.
    await page.getByRole('button', { name: 'Report the agent Summary agent' }).click();
    await page.getByRole('dialog').getByLabel('Reason').selectOption('spam');
    await page.getByLabel('Details (optional)').fill(`A report about ${category}.`);
    await page.getByRole('button', { name: 'Send report' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await open(boss, '/admin/reports');
    const report = boss.getByRole('listitem').filter({ hasText: `A report about ${category}.` });
    await expect(report.getByRole('link', { name: 'Stop it on the page Agents' })).toBeVisible();

    await open(page, '/agents');
    await page.getByRole('link', { name: 'Add agent' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Buyer agent');
    await page.getByLabel('Description').fill('It buys summaries for my team.');
    await page.getByRole('button', { name: 'Add agent' }).click();
    await page.waitForURL(/\/agents\/[0-9a-f-]{36}$/);
    const buyerPath = new URL(page.url()).pathname;
    await page.getByRole('button', { name: 'Add key' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Add key' }).click();
    const key = await page.getByRole('dialog').locator('code').innerText();
    await page.getByRole('button', { name: 'I copied the values' }).click();
    await page.getByRole('button', { name: 'Set limits' }).click();
    const limits = page.getByRole('dialog');
    await limits.getByLabel('Categories').fill(category);
    await limits.getByLabel('Total in INR').fill('much');
    await limits.getByRole('button', { name: 'Continue to payment' }).click();
    await expect(limits.getByText('Write "Total" as a number.')).toBeVisible();
    await limits.getByLabel('Total in INR').fill('500');
    await limits.getByLabel('Limit for each order in INR').fill('200');
    // A second click while the payment page loads must not make a second request.
    let requests = 0;
    page.on('request', (request) => {
      const isRule = new URL(request.url()).pathname.endsWith('/rules');
      if (request.method() === 'POST' && isRule) requests += 1;
    });
    await page.route('**/checkout/test/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await route.continue();
    });
    // The page clicks, because Playwright waits for the new page before its next click.
    await limits.getByRole('button', { name: 'Continue to payment' }).evaluate((button) => {
      setTimeout(() => (button as HTMLButtonElement).click(), 0);
      setTimeout(() => (button as HTMLButtonElement).click(), 2000);
    });
    await page.waitForURL('**/checkout/test/**');
    expect(requests).toBe(1);
    await page.unroute('**/checkout/test/**');
    await expect(page.getByRole('heading', { name: 'Spending limits of an agent' })).toBeVisible();
    await page.getByRole('button', { name: 'Pay', exact: true }).click();
    await page.getByRole('link', { name: 'Continue' }).click();
    await page.waitForURL('**/agents');

    // The agent buys through the web address, as a true agent does.
    const ask = async (operation: string, input: object) => {
      const response = await fetch(`${APP_URL}/api/a2a`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${key}`,
          'content-type': 'application/json',
          'a2a-version': '1.0',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'SendMessage',
          params: {
            message: {
              messageId: 'message-1',
              role: 'ROLE_USER',
              parts: [{ data: { operation, input } }],
            },
          },
        }),
      });
      return (await response.json()).result;
    };
    const found = await ask('search_offers', { category });
    const [offer] = found.message.parts[0].data.result.offers;
    const placed = await ask('place_order', {
      offerId: offer.id,
      input: { text: 'A long text' },
      requestKey: 'request-1',
    });
    expect(placed.task.status.state).toBe('TASK_STATE_SUBMITTED');

    await open(page, '/agents');
    await page.getByRole('link', { name: '1 order waits for you' }).click();
    await examine(page, `${buyerPath}/orders`);
    await page.getByRole('button', { name: 'Approve order' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(async () => {
      await open(page, `${buyerPath}/orders`);
      await expect(page.getByText('Passed', { exact: true })).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 20_000 });
    await examine(page, `${buyerPath}/orders`);
    await examine(page, `${buyerPath}/calls`);

    // The owner refuses a second order, and pays nothing for it.
    await ask('place_order', {
      offerId: offer.id,
      input: { text: 'A different text' },
      requestKey: 'request-2',
    });
    await open(page, `${buyerPath}/orders`);
    await page.getByRole('button', { name: 'Refuse order' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Refuse' }).click();
    await expect(page.getByText('The owner refused the order.')).toBeVisible();
    await open(page, buyerPath);
    await expect(page.getByText('₹100 of ₹500 spent')).toBeVisible();
    await examine(page, buyerPath);
    await page.getByRole('button', { name: 'Stop spending' }).click();
    await page.getByRole('button', { name: 'Yes, stop spending' }).click();
    await expect(page.getByText('Ended', { exact: true })).toBeVisible();

    await examine(seller, sellerPath);
    await open(boss, '/admin/agents');
    await boss.getByRole('button', { name: 'Hold the sale A short summary' }).first().click();
    await boss.getByLabel('Reason').fill('We examine this sale.');
    await boss.getByRole('button', { name: 'Hold sale' }).click();
    await expect(boss.getByText('On hold', { exact: true })).toBeVisible();
    await examine(boss, '/admin/agents');
    await boss.getByRole('button', { name: 'Stop the agent Summary agent' }).first().click();
    await boss.getByLabel('Reason').fill('The agent sells false data.');
    await boss.getByRole('button', { name: 'Stop agent' }).click();
    await expect(boss.getByText('The agent sells false data.')).toBeVisible();
    await open(seller, sellerPath);
    await expect(seller.getByText('The agent sells false data.')).toBeVisible();
  } finally {
    await server.stop();
  }
});
