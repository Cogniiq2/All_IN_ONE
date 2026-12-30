/**
 * The website, Galerie 26 and the Schulstraße flight are separate route groups
 * in one application. Moving between them is a soft navigation, so whatever one
 * leaves behind on <html> or <body> follows the visitor into the next.
 */
import { expect, test, type Page } from '@playwright/test';

/** Real input, not scrollTo(): a scroll lock stops the wheel but not a script. */
async function expectScrollable(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior }));
  await page.mouse.move(640, 360);
  await page.mouse.wheel(0, 500);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
}

async function openFirstWork(page: Page): Promise<void> {
  await page.goto('/gallery');
  await page.evaluate(() => { (window as unknown as { soft: boolean }).soft = true; });
  await page.locator('a[href^="/gallery/werke/"]').first().click();
  await page.waitForURL('**/gallery/werke/**');
}

for (const [name, open] of [
  ['artwork viewer', (page: Page) => page.locator('button:has(img)').first().click()],
  ['enquiry panel', (page: Page) => page.getByRole('button', { name: 'Kaufanfrage stellen' }).first().click()],
] as const) {
  test(`browser Back with the ${name} open leaves no scroll lock behind`, async ({ page }) => {
    await openFirstWork(page);
    await open(page);
    await expect(page.locator('dialog[open]')).toBeVisible();
    await page.goBack();
    await page.waitForURL((url) => url.pathname === '/gallery');
    expect(await page.evaluate(() => (window as unknown as { soft?: boolean }).soft)).toBe(true);
    await expectScrollable(page);

    await page.locator('footer a[href="/"]').first().click();
    await page.waitForURL((url) => url.pathname === '/');
    await expectScrollable(page);
  });
}

test('the flight stays a preview: noindex, outside the sitemap, not linked from the homepage', async ({ page, request }) => {
  expect(await (await request.get('/sitemap.xml')).text()).not.toContain('/schulstrasse<');
  await page.goto('/');
  await expect(page.locator('a[href="/schulstrasse"]')).toHaveCount(0);
  await page.goto('/schulstrasse');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
});

test('with reduced motion the flight is an ordinary page and never loads the scene', async ({ page }) => {
  const scripts: string[] = [];
  page.on('response', async (r) => {
    if (r.url().endsWith('.js') && (await r.text().catch(() => '')).includes('WebGLRenderer')) scripts.push(r.url());
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/schulstrasse', { waitUntil: 'networkidle' });
  await expect(page.locator('[data-live]')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Design-Apartment I', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Design-Apartment II', exact: true })).toBeVisible();
  expect(scripts).toEqual([]);

  // Leaving for the website: its own navigation, a page that scrolls, no scene.
  await page.locator('header a[href="/"]').first().click();
  await page.waitForURL((url) => url.pathname === '/');
  await expectScrollable(page);
  expect(scripts).toEqual([]);
});

test('repeated visits to the flight give their WebGL contexts back', async ({ page }) => {
  await page.addInitScript(() => {
    const seen: WebGLRenderingContext[] = [];
    (window as unknown as { contexts: WebGLRenderingContext[] }).contexts = seen;
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      const context = (original as (...a: unknown[]) => unknown).apply(this, args) as WebGLRenderingContext | null;
      if (context && String(args[0]).startsWith('webgl') && !seen.includes(context)) seen.push(context);
      return context;
    } as typeof original;
  });
  const contexts = () =>
    page.evaluate(() => {
      const all = (window as unknown as { contexts: WebGLRenderingContext[] }).contexts;
      return { made: all.length, alive: all.filter((c) => !c.isContextLost()).length };
    });
  await page.goto('/schulstrasse');
  await page.waitForTimeout(500);
  test.skip((await contexts()).made === 0, 'this browser has no WebGL');
  for (let visit = 0; visit < 3; visit += 1) {
    await expect(page.locator('[data-live] canvas')).toHaveCSS('opacity', '1', { timeout: 30_000 });
    await page.locator('header a[href="/"]').first().click();
    await page.waitForURL((url) => url.pathname === '/');
    await expect.poll(async () => (await contexts()).alive).toBe(0);
    await page.goBack();
    await page.waitForURL('**/schulstrasse');
  }
});
