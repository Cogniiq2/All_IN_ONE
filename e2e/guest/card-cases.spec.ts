/**
 * G20–G23 · Card payment through Stripe's Payment Element (simulated Stripe.js
 * and Stripe API). The browser authorises; only the server captures, after
 * re-reading the PaymentIntent and the Beds24 hold.
 */

import { expect, test } from '@playwright/test';
import { approveAndReturn, createOrder, driveToCardPayment, fillContact, futureStay, installFakePayPal, installFakeStripe, intent, isolateClient, latestReference, next, openBooking, pickDates, resetAll, sims, sql, waitForIntent } from '../support';

test.beforeEach(async ({ page }) => {
  await resetAll();
  await isolateClient(page);
  await installFakeStripe(page);
  await installFakePayPal(page);
});

async function payByCard(page: import('@playwright/test').Page, card: string) {
  await page.locator('[data-sim="stripe-card"]').fill(card);
  await page.getByRole('button', { name: /bezahlen$/ }).click();
}

test('G20 · card: authorised in the browser, captured by the server, confirmed — the hold time is shown meanwhile', async ({ page }) => {
  const reference = await driveToCardPayment(page);
  await expect(page.locator('[data-hold-until]')).toContainText('für Sie reserviert');
  // Methods are fixed while the nights are held for this payment.
  await expect(page.getByRole('button', { name: /PayPal/ }).first()).toBeDisabled();
  await payByCard(page, '4242424242424242');
  await expect(page.getByRole('heading', { name: 'Ihre Buchung ist bestätigt' })).toBeVisible();
  const row = await waitForIntent(reference, (r) => r.status === 'confirmed');
  expect(row.payment_status).toBe('paid');
  expect(row.payment_order_id).toMatch(/^pi_/);
  const stripe = await sims.stripe.state();
  expect(stripe.intents).toHaveLength(1);
  expect(stripe.intents[0]).toMatchObject({ status: 'succeeded', capture_method: 'manual' });
});

test('G21 · declined card: Stripe\'s message in place, same PaymentIntent retried, one booking', async ({ page }) => {
  const reference = await driveToCardPayment(page);
  await payByCard(page, 'decline');
  await expect(page.getByRole('alert')).toHaveText('Ihre Karte wurde abgelehnt.');
  expect(intent(reference)?.payment_status).not.toBe('paid');
  await payByCard(page, '4242424242424242');
  await expect(page.getByRole('heading', { name: 'Ihre Buchung ist bestätigt' })).toBeVisible();
  expect((await sims.stripe.state()).intents).toHaveLength(1);
  expect(sql(`select count(*) from bolagio_booking_intents`)).toBe('1');
});

test('G22 · card → "another method" → PayPal: the PaymentIntent is cancelled, PayPal pays, one hold', async ({ page }) => {
  const reference = await driveToCardPayment(page);
  await page.getByRole('button', { name: 'Andere Zahlungsart wählen' }).click();
  await page.getByRole('button', { name: /PayPal/ }).first().click();
  await page.getByRole('button', { name: 'Zahlungspflichtig buchen' }).click();
  const orderId = await createOrder(page);
  expect((await sims.stripe.state()).intents[0].status).toBe('canceled');
  await approveAndReturn(page, orderId, false);
  await expect(page.getByRole('heading', { name: 'Ihre Buchung ist bestätigt' })).toBeVisible();
  expect((await waitForIntent(reference, (r) => r.status === 'confirmed')).payment_order_id).toBe(orderId);
  expect(sql(`select count(*) from bolagio_booking_intents`)).toBe('1');
});

test('G23 · Stripe.js cannot load: "nichts abgebucht", the hold stands, the guest can choose again', async ({ page }) => {
  await page.unroute('https://js.stripe.com/**');
  await installFakeStripe(page, 'unavailable');
  await openBooking(page);
  await next(page);
  await pickDates(page, futureStay());
  await next(page);
  await fillContact(page);
  await next(page);
  await page.getByRole('button', { name: /^Karte/ }).click();
  await page.getByRole('button', { name: 'Zahlungspflichtig buchen' }).click();
  await expect(page.getByText('Es wurde nichts abgebucht.').first()).toBeVisible();
  const row = intent(latestReference());
  expect(row?.payment_status).not.toBe('paid');
  expect(['hold_created', 'payment_session_created']).toContain(row?.status);
  await expect(page.getByRole('button', { name: 'Zahlungspflichtig buchen' })).toBeEnabled();
});
