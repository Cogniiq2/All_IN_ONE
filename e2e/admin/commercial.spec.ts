/**
 * C01–C04 · BoLaGio Control → Direct rates (ADR-002), against the real
 * migration (#15), the real PostgREST and the Beds24 simulator.
 *
 * The lifecycle is driven through the screen exactly as an owner would:
 * draft from the proposal → edit → approve → put in force → suspend. Every
 * step is proven in the database and, where it matters, on a guest quote.
 *
 * Simulator prices: offer 1 (one bedroom) 120 €/night, offer 2 150 €/night.
 */

import { expect, test, type Page } from '@playwright/test';
import { futureStay, isolateClient, operatorSession, resetAll, sql, state } from '../support';

test.beforeEach(async ({ page }) => {
  await resetAll();
  await isolateClient(page);
});

let quoteIp = 0;
/** One guest quote through the public API, from a distinct client address. */
async function quote(stay: { arrival: string; departure: string }): Promise<{ totalCents: number; pricing: { tier: string; referenceTotalCents: number; adjustmentCents: number; policy: { version: number } | null }; components: Array<{ code?: string; amountCents: number }> }> {
  quoteIp += 1;
  const r = await fetch(`${state().app}/api/booking/quote`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': `10.77.0.${quoteIp}` },
    body: JSON.stringify({ unitSlug: 'schulstrasse-i', checkIn: stay.arrival, checkOut: stay.departure, adults: 2, children: 0, bedroomPackage: 'one_bedroom' }),
  });
  expect(r.status).toBe(200);
  return r.json();
}

/** Answer the next prompt/confirm with `value` (the version number, a reason, …). */
function answerNextDialog(page: Page, value: string): void {
  page.once('dialog', (d) => void d.accept(value));
}

/** Create v1 from the proposal with exclusions cleared, so the test never depends on today's date. */
async function createDraft(page: Page): Promise<void> {
  await page.goto('/admin/commercial');
  await page.locator('summary', { hasText: 'New draft' }).click();
  const form = page.locator('details[open] form').last();
  await form.locator('textarea[name="public_excluded"]').fill('');
  await form.locator('textarea[name="member_excluded"]').fill('');
  await form.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByText('Draft v1 saved.')).toBeVisible();
}

test('C01 · a viewer reads the posture and history but is offered no write', async ({ page, context }) => {
  await operatorSession(context, 'viewer');
  const response = await page.goto('/admin/commercial');
  expect(response?.headers()['x-robots-tag']).toContain('noindex');
  await expect(page.getByRole('heading', { name: 'Direct rates' })).toBeVisible();
  await expect(page.getByText('Every quote is exactly the Beds24 offer')).toBeVisible();
  await expect(page.getByText('No version is in force.')).toBeVisible();
  await expect(page.getByText('No version yet')).toBeVisible();
  await expect(page.locator('summary', { hasText: 'New draft' })).toHaveCount(0);
  // The simulator works for everyone: with no version it shows the proposal.
  await expect(page.getByRole('columnheader', { name: 'BoLaGio keeps (est.)' })).toBeVisible();
});

test('C02 · an operator drafts and edits; only an administrator approves and puts it in force; quotes follow', async ({ page, context }) => {
  const stay = futureStay(40, 3);
  const plain = await quote(stay);
  expect(plain.totalCents).toBe(36_000);
  expect(plain.pricing).toMatchObject({ tier: 'public', adjustmentCents: 0, policy: null });

  // Operator: draft from the proposal, then edit it.
  await operatorSession(context, 'operator');
  await createDraft(page);
  await expect(page.locator('article', { hasText: 'v1' }).getByText('Draft', { exact: true })).toBeVisible();
  expect(sql(`select status || ':' || (document->'tiers'->'public'->>'reductionBps') from bolagio_commercial_policies where version = 1`)).toBe('draft:500');

  await page.locator('article', { hasText: 'v1' }).locator('summary', { hasText: 'Edit this draft' }).click();
  const edit = page.locator('article', { hasText: 'v1' }).locator('form');
  await edit.locator('input[name="public_percent"]').fill('6');
  await edit.locator('input[name="note"]').fill('E2E edit');
  await edit.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft v1 saved.')).toBeVisible();
  expect(sql(`select (document->'tiers'->'public'->>'reductionBps') || ':' || note from bolagio_commercial_policies where version = 1`)).toBe('600:E2E edit');

  // A draft prices nothing.
  expect((await quote(stay)).totalCents).toBe(36_000);

  // The operator may not approve.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Approve…' })).toHaveCount(0);

  // Administrator: approve (typed version), then put in force (typed version).
  await context.clearCookies();
  await operatorSession(context, 'admin');
  await page.goto('/admin/commercial');
  answerNextDialog(page, '1');
  await page.getByRole('button', { name: 'Approve…' }).click();
  await expect(page.locator('article', { hasText: 'v1' }).getByText('Approved', { exact: true })).toBeVisible();
  // Approved is frozen: no editor any more.
  await expect(page.locator('summary', { hasText: 'Edit this draft' })).toHaveCount(0);

  answerNextDialog(page, '1');
  await page.getByRole('button', { name: 'Put in force…' }).click();
  await expect(page.getByText('Version 1 prices every new direct quote')).toBeVisible();
  expect(sql(`select status || ':' || approved_by || ':' || activated_by from bolagio_commercial_policies where version = 1`)).toBe('active:admin@example.com:admin@example.com');

  // A NEW quote now carries the direct advantage: 6 % of 360 € = 21.60 €.
  const priced = await quote(stay);
  expect(priced.totalCents).toBe(36_000 - 2_160);
  expect(priced.pricing).toMatchObject({ tier: 'public', referenceTotalCents: 36_000, adjustmentCents: -2_160, policy: { version: 1 } });
  expect(priced.components.find((c) => c.code === 'commercial:direct')?.amountCents).toBe(-2_160);

  // Suspend: the next quote is the plain offer again, without a deploy.
  answerNextDialog(page, 'E2E: owner paused the advantage');
  await page.getByRole('button', { name: 'Suspend now…' }).click();
  await expect(page.locator('article', { hasText: 'v1' }).getByText('Suspended', { exact: true })).toBeVisible();
  await expect(page.getByText('Every quote is exactly the Beds24 offer')).toBeVisible();
  expect((await quote(stay)).totalCents).toBe(36_000);

  // Every step is in the audit log, by the person who took it.
  expect(sql(`select string_agg(action || '/' || operator_email, ',' order by created_at) from bolagio_admin_audit_log where action like 'commercial.%' and outcome = 'ok'`)).toBe(
    'commercial.draft_create/operator@example.com,commercial.draft_update/operator@example.com,commercial.approve/admin@example.com,commercial.activate/admin@example.com,commercial.suspend/admin@example.com'
  );
});

test('C03 · a wrong confirmation changes nothing', async ({ page, context }) => {
  await operatorSession(context, 'admin');
  await createDraft(page);
  answerNextDialog(page, '7');
  await page.getByRole('button', { name: 'Approve…' }).click();
  await page.waitForTimeout(500);
  expect(sql(`select status from bolagio_commercial_policies where version = 1`)).toBe('draft');
});

test('C04 · live preview prices one read-only Beds24 offer with a draft; the simulator compares channels', async ({ page, context }) => {
  const stay = futureStay(45, 3);
  await operatorSession(context, 'operator');
  await createDraft(page);

  const preview = page.locator('#preview');
  await preview.locator('input[name="check_in"]').fill(stay.arrival);
  await preview.locator('input[name="check_out"]').fill(stay.departure);
  await preview.getByRole('button', { name: 'Price this stay' }).click();
  const row = preview.getByRole('row', { name: /Every guest booking direct/ });
  // 5 % (the proposal) of 360 € = 18 €; the guest pays 342 €.
  await expect(row).toContainText('360,00');
  await expect(row).toContainText('342,00');
  await expect(preview.getByText(/priced with v1\. Nothing was written anywhere\./)).toBeVisible();
  // The preview wrote nothing: still one draft, no booking.
  expect(sql(`select count(*) from bolagio_commercial_policies`)).toBe('1');
  expect(sql(`select count(*) from bolagio_booking_intents`)).toBe('0');

  const sim = page.locator('#simulator');
  await expect(sim.getByRole('row', { name: /^Booking\.com \(same list price/ })).toBeVisible();
  await expect(sim.getByRole('row', { name: /Direct, every guest/ })).toBeVisible();
});
