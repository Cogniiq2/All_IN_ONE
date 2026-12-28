/**
 * The public site sends no Content-Security-Policy yet (next.config.js). This is the
 * candidate, ENFORCED here on every page of the journey, so that switching it on
 * is a decision about the real providers only (docs/release/edge-plan.md §3):
 * their scripts are stand-ins in this suite.
 */

import { expect, test, type Page } from '@playwright/test';
import { approveAndReturn, createOrder, driveToCardPayment, driveToPayment, installFakePayPal, installFakeStripe, isolateClient, resetAll } from '../support';

const PAYPAL = 'https://*.paypal.com https://*.paypalobjects.com';
const STRIPE = 'https://js.stripe.com https://*.js.stripe.com';
const TURNSTILE = 'https://challenges.cloudflare.com';

export const CANDIDATE = [
  "default-src 'self'",
  // 'unsafe-inline': the pages are prerendered, so no per-request nonce exists.
  `script-src 'self' 'unsafe-inline' ${STRIPE} ${PAYPAL} ${TURNSTILE}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https://*.stripe.com ${PAYPAL}`,
  "font-src 'self' data:",
  `connect-src 'self' https://api.stripe.com ${PAYPAL}`,
  `frame-src ${STRIPE} https://hooks.stripe.com https://*.paypal.com ${TURNSTILE} https://www.google.com`,
  "form-action 'self' https://*.paypal.com",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

async function enforce(page: Page): Promise<string[]> {
  const violations: string[] = [];
  await page.exposeFunction('__violation', (text: string) => { violations.push(text); });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      void (window as unknown as { __violation: (t: string) => void }).__violation(`${location.pathname}: ${e.effectiveDirective} ${e.blockedURI}`);
    });
  });
  await page.route((url) => url.origin === 'http://127.0.0.1:3100', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch({ maxRedirects: 0 });
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': CANDIDATE } });
  });
  return violations;
}

test.beforeEach(async ({ page }) => {
  await resetAll();
  await isolateClient(page);
  await installFakePayPal(page);
  await installFakeStripe(page);
});

test('G24 · the candidate content policy, enforced, breaks no page and neither payment', async ({ page }) => {
  const violations = await enforce(page);
  const answer = await page.goto('/');
  expect(answer?.headers()['content-security-policy']).toBe(CANDIDATE);
  for (const path of ['/apartments', '/contact', '/faq', '/journal', '/gallery', '/datenschutz', '/agb']) {
    await page.goto(path);
    await expect(page.locator('h1').first()).toBeVisible();
  }
  await driveToPayment(page);
  await approveAndReturn(page, await createOrder(page), true);
  await expect(page.getByRole('heading', { name: 'Ihre Buchung ist bestätigt' })).toBeVisible();

  await resetAll();
  await driveToCardPayment(page);
  await page.locator('[data-sim="stripe-card"]').fill('4242424242424242');
  await page.getByRole('button', { name: /bezahlen$/ }).click();
  await expect(page.getByRole('heading', { name: 'Ihre Buchung ist bestätigt' })).toBeVisible();
  expect(violations).toEqual([]);

  // The policy is really in force: a foreign script is refused.
  await page.evaluate(() => { const s = document.createElement('script'); s.src = 'https://example.com/x.js'; document.head.append(s); });
  await expect.poll(() => violations.join()).toContain('script-src-elem https://example.com');
});
