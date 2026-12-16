/**
 * BoLaGio Atelier in BoLaGio Control — the operator's evening, end to end:
 * draft → VAT refused → publish → a guest buys → the door admits once →
 * capacity guard → CSV with the formula guard → refund through Stripe,
 * recorded only by the verified webhook → tickets void → email. Plus what
 * a viewer may not do.
 */
import { expect, test, type Page } from '@playwright/test';
import { operatorSession } from '../support';
import { asql, atelierStripe, berlinLocal, buyViaCheckout, mail, resetAtelier, runOutbox, waitFor } from './support';

test.beforeEach(async () => {
  resetAtelier({ edition: false });
  await atelierStripe.reset();
  await mail.reset();
});

/** Answer the next prompts/confirms in order. */
function answer(page: Page, ...values: string[]): void {
  const queue = [...values];
  const handler = (d: import('@playwright/test').Dialog) => {
    void d.accept(queue.shift());
    if (queue.length === 0) page.off('dialog', handler);
  };
  page.on('dialog', handler);
}

test('an administrator runs an evening from draft to refund', async ({ page, context }) => {
  await operatorSession(context, 'admin', 'owner@example.com');
  await page.goto('/admin/atelier');
  await expect(page.getByRole('heading', { name: 'Evenings', level: 1 })).toBeVisible();

  // ── Draft, without VAT ───────────────────────────────────────────────
  const form = page.locator('#new');
  await form.getByLabel('Address (slug)').fill('atelier-session-admin');
  await form.getByLabel('Title (DE)').fill('Atelier Session (Admin-Test)');
  await form.getByLabel('Start (Bayreuth time)').fill(berlinLocal(12, '19:00'));
  await form.getByLabel('End (Bayreuth time)').fill(berlinLocal(12, '22:00'));
  await form.getByLabel('Capacity (seats)').fill('10');
  await form.getByLabel('Price per seat, € incl. VAT').fill('59,00');
  await form.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/admin\/atelier\/editions\/[0-9a-f-]{36}$/);
  expect(asql(`select status || ':' || price_cents || ':' || coalesce(vat_rate_bp::text, 'null') from atelier.editions where slug = 'atelier-session-admin'`)).toBe('draft:5900:null');
  await expect(page.getByText('VAT is not set')).toBeVisible();

  // ── Publishing without VAT is refused by the database ────────────────
  answer(page, '');
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText(/Set the VAT rate/)).toBeVisible();
  expect(asql(`select status from atelier.editions where slug = 'atelier-session-admin'`)).toBe('draft');

  // ── Set VAT (a TEST value), publish ──────────────────────────────────
  await page.locator('#edit').getByLabel('VAT % (set with the Steuerberater)').fill('19');
  await page.locator('#edit').getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('#edit').getByText('Saved.')).toBeVisible();
  await page.reload();
  answer(page, '');
  await page.getByRole('button', { name: 'Publish' }).click();
  await waitFor(() => asql(`select status from atelier.editions where slug = 'atelier-session-admin'`), (v) => v === 'published');

  // ── A guest buys two seats (one with a formula-shaped name) ──────────
  const order = await buyViaCheckout('atelier-session-admin', 2, { firstName: '=HYPERLINK("x")', lastName: 'Test', email: 'guest@example.com' });
  await page.reload();
  await expect(page.locator('#orders').getByText(order)).toBeVisible();

  // ── Capacity cannot drop below what is sold ──────────────────────────
  await page.locator('#edit').getByLabel('Capacity (seats)').fill('1');
  await page.locator('#edit').getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('#edit').getByText(/Capacity cannot be lower than the seats already held or sold \(2\)/)).toBeVisible();

  // ── CSV: guest list with codes; formulas neutralised ─────────────────
  const editionId = asql(`select id from atelier.editions where slug = 'atelier-session-admin'`);
  const csv = await (await page.request.get(`/admin/atelier/editions/${editionId}/export?kind=guests`)).text();
  const codes = asql(`select string_agg(code, ',' order by seq) from atelier.tickets t join atelier.orders o on o.id = t.order_id where o.order_number = '${order}'`).split(',');
  expect(csv).toContain(codes[0]);
  expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  expect(csv).not.toMatch(/(^|;)=HYPERLINK/m);

  // ── The door: admitted once, duplicate refused, unknown refused ──────
  // (the evening is 12 days out; the door lists today's evenings, so move it to tonight for the check-in)
  asql(`update atelier.editions set doors_at = now() + interval '1 hour', starts_at = now() + interval '90 minutes', ends_at = now() + interval '5 hours' where id = '${editionId}'`);
  await page.goto('/admin/atelier/check-in');
  const code = page.getByLabel('Ticket code');
  await code.fill(codes[0].toLowerCase().replace(/-/g, ' '));
  await page.getByRole('button', { name: 'Check in' }).click();
  await expect(page.locator('[data-result="admitted"]')).toBeVisible();
  await code.fill(codes[0]);
  await page.getByRole('button', { name: 'Check in' }).click();
  await expect(page.locator('[data-result="duplicate"]')).toBeVisible();
  await code.fill('ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ');
  await page.getByRole('button', { name: 'Check in' }).click();
  await expect(page.locator('[data-result="unknown"]')).toBeVisible();
  expect(asql(`select count(*) from atelier.checkins`)).toBe('3');
  expect(asql(`select count(*) from atelier.tickets where status = 'checked_in'`)).toBe('1');

  // ── Refund: requested here, sent to Stripe, recorded by the webhook ──
  await page.goto(`/admin/atelier/editions/${editionId}`);
  answer(page, order, 'Guest cannot attend');
  await page.locator('#orders').getByRole('button', { name: 'Refund…' }).click();
  await expect(page.getByText(/Stripe accepted the refund/)).toBeVisible();
  await waitFor(() => asql(`select status from atelier.orders where order_number = '${order}'`), (v) => v === 'refunded');
  expect(asql(`select count(*) from atelier.tickets t join atelier.orders o on o.id = t.order_id where o.order_number = '${order}' and t.status = 'void'`)).toBe('2');
  expect(asql(`select refunded_cents from atelier.orders where order_number = '${order}'`)).toBe('11800');
  const sim = await atelierStripe.state();
  expect(sim.refunds).toHaveLength(1);
  expect(sim.refunds[0]).toMatchObject({ amount: 11800, metadata: { bolagio_area: 'atelier' } });
  await runOutbox();
  expect((await mail.messages()).some((m) => m.to[0] === 'guest@example.com' && /Erstattung|refund/i.test(m.subject))).toBe(true);
  // A voided ticket no longer opens the door.
  await page.goto('/admin/atelier/check-in');
  await page.getByLabel('Ticket code').fill(codes[1]);
  await page.getByRole('button', { name: 'Check in' }).click();
  await expect(page.locator('[data-result="void"]')).toBeVisible();
  // Every operator step is in the Atelier's own audit log.
  expect(Number(asql(`select count(*) from atelier.audit_log where actor = 'owner@example.com'`))).toBeGreaterThanOrEqual(4);
});

test('a viewer sees the evening but cannot publish, refund, export or admit', async ({ page, context }) => {
  resetAtelier();
  await buyViaCheckout('atelier-session-e2e', 1);
  await operatorSession(context, 'viewer', 'viewer@example.com');
  const editionId = asql(`select id from atelier.editions where slug = 'atelier-session-e2e'`);
  await page.goto(`/admin/atelier/editions/${editionId}`);
  await expect(page.getByRole('heading', { name: 'Atelier Session (Test)' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Publish|Unpublish|Cancel evening/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Refund…' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /CSV/ })).toHaveCount(0);
  expect((await page.request.get(`/admin/atelier/editions/${editionId}/export?kind=guests`)).status()).toBe(403);
  await page.goto('/admin/atelier/check-in');
  await expect(page.getByText('Your role cannot admit guests')).toBeVisible();
});

test('without a session the Atelier admin and its export are closed', async ({ page }) => {
  resetAtelier();
  const editionId = asql(`select id from atelier.editions where slug = 'atelier-session-e2e'`);
  await page.goto('/admin/atelier');
  await expect(page).toHaveURL(/\/admin\/login/);
  const r = await page.request.get(`/admin/atelier/editions/${editionId}/export?kind=orders`, { maxRedirects: 0 });
  expect([302, 307, 401]).toContain(r.status());
});
