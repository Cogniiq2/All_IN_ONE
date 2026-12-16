/**
 * BoLaGio Atelier — every public page and the operator's main screens, on a
 * desktop (1280) and a phone (390): no horizontal overflow, ever.
 *
 * Screenshots are written only when ATELIER_SCREENS_DIR is set (for the
 * report); the overflow assertions run in every suite run.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { operatorSession } from '../support';
import { EDITION, asql, atelierStripe, buyViaCheckout, mail, resetAtelier } from './support';

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

const SHOTS = process.env.ATELIER_SCREENS_DIR;

async function noOverflow(page: Page): Promise<void> {
  const { scroll, inner } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  expect(scroll, `scrollWidth ${scroll} > innerWidth ${inner} on ${page.url()}`).toBeLessThanOrEqual(inner);
}

async function visit(browser: Browser, vp: (typeof VIEWPORTS)[number], path: string, name: string, admin = false): Promise<void> {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: SHOTS ? 2 : 1,
    isMobile: vp.name === 'mobile',
    hasTouch: vp.name === 'mobile',
    baseURL: test.info().project.use.baseURL,
  });
  try {
    if (admin) await operatorSession(context, 'admin', 'owner@example.com');
    const page = await context.newPage();
    const response = await page.goto(path);
    expect(response?.status(), `${path} status`).toBeLessThan(400);
    await page.waitForLoadState('networkidle');
    await noOverflow(page);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${vp.name}-${name}.png`, fullPage: true });
  } finally {
    await context.close();
  }
}

test.beforeEach(async () => {
  resetAtelier();
  await atelierStripe.reset();
  await mail.reset();
});

test('public Atelier pages fit desktop and phone', async ({ browser }) => {
  test.setTimeout(180_000);
  const number = await buyViaCheckout(EDITION, 2);
  const session = asql(`select stripe_session_id from atelier.orders where order_number = '${number}'`);
  const pages: [string, string][] = [
    ['/atelier', 'landing'],
    ['/atelier/events', 'events'],
    [`/atelier/events/${EDITION}`, 'edition'],
    [`/atelier/checkout/${EDITION}`, 'checkout'],
    [`/atelier/checkout/success?session_id=${session}`, 'success'],
    ['/atelier/private-events', 'private-events'],
    ['/atelier/faq', 'faq'],
    ['/atelier/gutscheine', 'vouchers'],
  ];
  for (const vp of VIEWPORTS) for (const [path, name] of pages) await visit(browser, vp, path, name);
});

test('Atelier in Control fits desktop and phone', async ({ browser }) => {
  test.setTimeout(120_000);
  await buyViaCheckout(EDITION, 1);
  const id = asql(`select id from atelier.editions where slug = '${EDITION}'`);
  const pages: [string, string][] = [
    ['/admin/atelier', 'admin-overview'],
    [`/admin/atelier/editions/${id}`, 'admin-edition'],
    ['/admin/atelier/check-in', 'admin-door'],
    ['/admin/atelier/enquiries', 'admin-enquiries'],
  ];
  for (const vp of VIEWPORTS) for (const [path, name] of pages) await visit(browser, vp, path, name, true);
});
