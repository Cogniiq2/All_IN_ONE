/**
 * G01–G04 · The booking dialog end to end: a confirmed stay in German, in
 * English, on a paid-but-unfinalized reservation, and with the buyer
 * walking away at PayPal.
 */

import { expect, test } from '@playwright/test';
import { approveAndReturn, buyerCancels, createOrder, driveToPayment, dueNow, installFakePayPal, intent, isolateClient, lapseHold, reconcile, resetAll, sims, sql, sweepLapsed, sync, waitForIntent } from '../support';

test.beforeEach(async ({ page }) => {
  await resetAll();
  await isolateClient(page);
  await installFakePayPal(page);
});

test('G01 · a guest books, pays and sees "bestätigt" only once the server confirmed — with a turnover and an outbox event behind it', async ({ page }) => {
  const reference = await driveToPayment(page);
  const orderId = await createOrder(page);
  expect(intent(reference)?.payment_order_id).toBe(orderId);
  // PayPal only, as the checkout promises: the standalone PayPal button, every other funding source disabled.
  await expect(page.locator('[data-sim="paypal"]')).toHaveAttribute('data-funding-source', 'paypal');
  const sdkUrl = new URL(await page.evaluate(() => (window as unknown as { __paypalSdkUrl: string }).__paypalSdkUrl));
  expect(sdkUrl.searchParams.get('disable-funding')?.split(',').sort()).toEqual(['card', 'credit', 'paylater', 'sepa']);

  await approveAndReturn(page, orderId, true);
  await expect(page.getByRole('heading', { name: 'Ihre Buchung ist bestätigt' })).toBeVisible();
  // The confirmation ticket pairs the label and the number as a <dt>/<dd> row.
  await expect(page.locator('dt', { hasText: /^Referenz$/ }).locator('xpath=following-sibling::dd[1]')).toHaveText(reference);

  const row = await waitForIntent(reference, (r) => r.status === 'confirmed');
  expect(row.payment_status).toBe('paid');
  expect(row.beds24_booking_id).toBeTruthy();
  expect(row.payment_capture_id).toBeTruthy();
  expect(row.paid_amount_cents).toBeGreaterThan(0);
  expect(sql(`select count(*) from bolagio_outbox_events where reference='${reference}' and event_type='booking.confirmed'`)).toBe('1');
  // The scheduled pass derives the turnover from the confirmed departure.
  await reconcile();
  expect(sql(`select count(*) from bolagio_turnovers t join bolagio_booking_intents i on i.id=t.intent_id where i.reference='${reference}' and t.status='required'`)).toBe('1');
  // The simulator saw exactly one capture — no retry, no duplicate.
  const calls = await sims.paypal.calls();
  expect(calls.filter((c: any) => /capture$/.test(c.path)).length).toBe(1);
  // One payment attempt, bound to that order, closed by the capture itself.
  expect(sql(`select string_agg(a.provider || ':' || a.provider_object_id || ':' || a.state, ',') from bolagio_payment_attempts a join bolagio_booking_intents i on i.id = a.intent_id where i.reference='${reference}'`)).toBe(`paypal:${orderId}:captured`);
});

test('G01b · Schulstraße II, once opened, books its OWN Beds24 room — never the other apartment', async ({ page }) => {
  sql(`update bolagio_units set is_bookable = true where slug = 'schulstrasse-ii'`);
  await sync();
  const reference = await driveToPayment(page, { slug: 'schulstrasse-ii' });
  await approveAndReturn(page, await createOrder(page), true);
  await expect(page.getByRole('heading', { name: 'Ihre Buchung ist bestätigt' })).toBeVisible();
  await waitForIntent(reference, (r) => r.status === 'confirmed');
  const rooms = (await sims.beds24.state()).bookings.map((b: { propertyId: number; roomId: number; status: string }) => `${b.propertyId}/${b.roomId}/${b.status}`);
  expect(rooms).toEqual(['354658/731146/confirmed']);
  expect(sql(`select string_agg(distinct u.slug, ',') from bolagio_booking_intents i join bolagio_units u on u.id = i.unit_id`)).toBe('schulstrasse-ii');
});

test('G02 · the same journey in English records the locale and renders English copy', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('bolagio-locale', 'en'));
  await page.goto('/apartments/schulstrasse-i');
  await page.getByRole('button', { name: 'Enquire directly' }).first().click();
  await expect(page.getByRole('heading', { name: 'How many of you are coming?' })).toBeVisible();
  await page.getByRole('radio', { name: /^2 Bedrooms/ }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'When would you like to come?' })).toBeVisible();
  const d = new Date(); d.setUTCDate(d.getUTCDate() + 45);
  const a = d.toISOString().slice(0, 10); d.setUTCDate(d.getUTCDate() + 2); const b = d.toISOString().slice(0, 10);
  const lab = (iso: string) => { const [y, m, dd] = iso.split('-'); return `${dd}.${m}.${y} — available`; };
  for (const iso of [a, b]) {
    for (let i = 0; i < 4; i += 1) {
      const day = page.getByRole('button', { name: lab(iso), exact: true });
      if (await day.count()) { await day.click(); break; }
      await page.getByRole('button', { name: 'Next month' }).click();
    }
  }
  await expect(page.getByText('Total')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.locator('#bk-name').fill('Grace Hopper');
  await page.locator('#bk-email').fill('grace@example.com');
  await page.locator('#bk-phone').fill('+1 555 0100');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: /PayPal/ }).first().click();
  // The order button's English label (ORDER_BUTTON_LABEL, § 312j BGB).
  await page.getByRole('button', { name: 'Book and pay' }).click();
  const orderId = await createOrder(page);
  await approveAndReturn(page, orderId, true);
  await expect(page.getByRole('heading', { name: 'Your booking is confirmed' })).toBeVisible();
  const reference = sql(`select reference from bolagio_booking_intents order by created_at desc limit 1`);
  const row = await waitForIntent(reference, (r) => r.status === 'confirmed');
  expect(row.locale).toBe('en');
  expect(row.guest_email).toBe('grace@example.com');
});

test('G03 · finalization fails at the channel manager: the guest is told "Zahlung erhalten", never "bestätigt"; one pass later it is confirmed', async ({ page }) => {
  await sims.beds24.mode('finalize', 'failure');
  const reference = await driveToPayment(page);
  const orderId = await createOrder(page);
  await approveAndReturn(page, orderId, true);
  await expect(page.getByRole('heading', { name: 'Zahlung erhalten' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ihre Buchung ist bestätigt' })).toHaveCount(0);
  const row = await waitForIntent(reference, (r) => r.status === 'finalization_failed');
  expect(row.payment_status).toBe('paid');
  expect(row.beds24_booking_id).toBeTruthy();

  await sims.beds24.mode('finalize', 'success');
  dueNow();
  await reconcile();
  const after = await waitForIntent(reference, (r) => r.status === 'confirmed');
  expect(after.beds24_booking_id).toBeTruthy();
});

test('G04 · the buyer cancels at PayPal: the dialog returns to the payment step, the hold stands, and only the lapsed lease releases it', async ({ page }) => {
  const reference = await driveToPayment(page);
  await createOrder(page);
  await buyerCancels(page);
  await expect(page.getByRole('button', { name: 'Zahlungspflichtig buchen' })).toBeVisible();
  expect(intent(reference)?.status).toBe('payment_session_created');
  expect(intent(reference)?.payment_status).toBe('order_created');

  lapseHold(reference);
  await sweepLapsed();
  const row = await waitForIntent(reference, (r) => r.status === 'released');
  // An order that was never approved is simply left behind; nothing was captured.
  expect(['order_created', 'cancelled']).toContain(row.payment_status);
  expect(row.payment_capture_id).toBeNull();
  expect((await sims.paypal.state()).captures.length).toBe(0);
  // The lapsed lease closed the booking's one attempt; nothing is left payable.
  expect(sql(`select string_agg(a.state, ',') from bolagio_payment_attempts a join bolagio_booking_intents i on i.id = a.intent_id where i.reference='${reference}'`)).toBe('expired');
  const beds = await sims.beds24.state();
  expect(beds.bookings.every((b: any) => b.status === 'cancelled')).toBe(true);
});
