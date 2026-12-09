import { expect, test, type Page } from '@playwright/test';

/**
 * Main flow in paper mode:
 *  1. Sender signs in with demo login (seed user jordanlee).
 *  2. Magic Send looks up a fresh non-user handle and sends $5 into escrow.
 *  3. A second browser context opens the claim link, demo-logs-in as that handle and claims.
 *  4. Balances are checked on both sides.
 *  5. The recipient cashes out $2 with a live quote.
 */

async function balance(page: Page): Promise<number> {
  const b = await page.evaluate(async () => {
    const tok = localStorage.getItem('sm_access');
    const r = await fetch('/sm-api/v1/me', { credentials: 'include', headers: tok ? { authorization: `Bearer ${tok}` } : {} });
    const j = await r.json();
    return String(j.balance ?? '0');
  });
  return Number(b.replace(/[^\d.-]/g, ''));
}

async function slide(page: Page, name: RegExp) {
  const slider = page.getByRole('slider', { name });
  await expect(slider).toBeVisible();
  await slider.focus();
  await page.keyboard.down('Enter');
  await page.waitForTimeout(900);
  await page.keyboard.up('Enter');
}

test('send to a non-user, claim in a second session, then cash out', async ({ browser, page }) => {
  const recipient = `jordanlee${Date.now().toString(36).slice(-6)}`;

  // 1. Sender demo login
  await page.goto('/signin');
  await page.getByTestId('demo-login').click();
  await page.waitForURL('**/app');
  await expect(page.getByText('Paper mode: no real money').first()).toBeVisible();

  // Make sure the sender has money (paper top-up through the on-ramp)
  let senderStart = await balance(page);
  if (senderStart < 20) {
    await page.goto('/app/add');
    await page.getByLabel('You get').fill('50');
    await page.getByRole('button', { name: /^Pay \$/ }).click();
    await expect(page.getByText(/added/).first()).toBeVisible();
    senderStart = await balance(page);
  }

  // 2. Magic Send
  await page.goto('/app/send');
  await page.getByLabel('Who are you paying?').fill(recipient);
  const card = page.getByRole('button', { name: new RegExp(`@${recipient}`) }).first();
  await expect(card).toBeVisible();
  await card.click();
  await page.getByLabel('Amount').fill('5');
  await expect(page.getByText('Fee (1%, min $0.10)')).toBeVisible();
  await page.getByRole('button', { name: 'Review payment' }).click();
  await expect(page.getByText("They'll get a link to claim it. If they don't claim in 30 days, you get it back.").first()).toBeVisible();
  await slide(page, /Slide to send \$5\.00/);

  await expect(page.getByText('Sent. Waiting for them to claim.')).toBeVisible();
  const claimUrl = (await page.locator('p.mono', { hasText: '/claim/' }).first().textContent())?.trim();
  expect(claimUrl).toMatch(/\/claim\//);
  const senderAfter = await balance(page);
  expect(senderAfter).toBeCloseTo(senderStart - 5.1, 2); // $5 + $0.10 minimum fee

  // 3. Recipient claims in a separate session
  const ctx = await browser.newContext();
  const rp = await ctx.newPage();
  await rp.goto(new URL(claimUrl!).pathname);
  await expect(rp.getByText(/sent you \$5\.00/)).toBeVisible();
  await rp.locator('#claim-demo').fill(recipient);
  await rp.getByTestId('claim-demo-login').click();
  await rp.getByTestId('claim-button').click();
  await expect(rp.getByText('is yours')).toBeVisible();

  // 4. Balances
  await rp.getByTestId('go-to-app').click();
  await rp.waitForURL('**/app');
  expect(await balance(rp)).toBeGreaterThanOrEqual(5);

  // 5. Cash out $2 with a quote
  await rp.goto('/app/cashout');
  await rp.getByRole('button', { name: /New bank account/ }).click();
  await rp.locator('main ul button').first().click(); // first available country
  await rp.locator('main ul button').first().click(); // first bank
  await rp.getByLabel('Account holder name').fill('Test Recipient');
  const inputs = rp.locator('main form input');
  const n = await inputs.count();
  for (let i = 0; i < n; i++) {
    const el = inputs.nth(i);
    if ((await el.inputValue()) === '') await el.fill('0123456789');
  }
  await rp.getByRole('button', { name: 'Save and continue' }).click();
  await rp.getByLabel('Cash out').fill('2');
  await rp.getByRole('button', { name: 'See quote' }).click();

  // KYC may be required for cash-out
  await expect(rp.getByText('They receive').or(rp.getByText('Verify your identity'))).toBeVisible();
  if (await rp.getByText('Verify your identity').isVisible()) {
    await rp.getByLabel('First name').fill('Test');
    await rp.getByLabel('Last name').fill('Recipient');
    await rp.getByLabel('Date of birth').fill('1990-01-01');
    await rp.getByLabel('Country').selectOption('NG');
    await rp.getByLabel('Home address').fill('1 Test Street, Lagos');
    await rp.getByRole('button', { name: 'Verify and continue' }).click();
  }

  await expect(rp.getByText('They receive')).toBeVisible();
  await expect(rp.getByText('Rate locked for')).toBeVisible();
  await slide(rp, /Slide to cash out \$2\.00/);
  await expect(rp.getByText('Cash-out on its way')).toBeVisible();
  await ctx.close();
});
