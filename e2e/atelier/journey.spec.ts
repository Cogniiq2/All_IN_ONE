/**
 * BoLaGio Atelier — the guest journey in a real browser, end to end:
 * discovery → edition → checkout → (simulated) Stripe Checkout → signed
 * webhook → tickets issued in the Atelier database → confirmation email
 * with QR codes. Plus the cancel / expiry path and the tamper refusals.
 *
 * Every assertion about money or tickets reads the Atelier DATABASE, never
 * the page: the success page is only allowed to say "booked" because the
 * database says paid.
 */
import { expect, test } from '@playwright/test';
import { EDITION, asql, atelierStripe, latestOrder, mail, resetAtelier, runOutbox, waitFor } from './support';

test.beforeEach(async () => {
  resetAtelier();
  await atelierStripe.reset();
  await mail.reset();
});

test('discovery → checkout → payment → tickets → confirmation email', async ({ page }) => {
  await page.goto('/atelier');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // The next bookable edition is above the fold, with real availability from the database.
  const next = page.locator(`a[href="/atelier/events/${EDITION}"]`).first();
  await expect(next).toBeVisible();
  await next.click();

  await expect(page).toHaveURL(new RegExp(`/atelier/events/${EDITION}$`));
  await expect(page.getByText('59,00 €').first()).toBeVisible();
  await page.getByRole('link', { name: /Plätze buchen/ }).first().click();

  await expect(page).toHaveURL(new RegExp(`/atelier/checkout/${EDITION}$`));
  await page.getByLabel('Anzahl Plätze').selectOption('2');
  await expect(page.getByText('118,00 €').first()).toBeVisible();
  await page.getByLabel('Vorname').fill('Erika');
  await page.getByLabel('Nachname').fill('Mustermann');
  await page.getByLabel('E-Mail für die Tickets').fill('erika@example.com');
  await page.getByRole('checkbox', { name: /Ticketbedingungen/ }).check();
  // The conditions being accepted are one click away.
  await expect(page.getByRole('link', { name: 'Ticketbedingungen' })).toHaveAttribute('href', '/agb');
  await page.getByRole('button', { name: 'Zahlungspflichtig buchen' }).click();

  // The browser is on the (simulated) hosted Stripe Checkout page.
  await expect(page.getByText('SIMULATED STRIPE CHECKOUT')).toBeVisible();
  const pending = latestOrder();
  expect(pending).toMatchObject({ status: 'pending', quantity: 2, total_cents: 11800 });
  expect(pending?.stripe_session_id).toMatch(/^cs_test_/);
  // The amount Stripe was asked for is the DATABASE's total.
  const simState = await atelierStripe.state();
  expect(simState.sessions[0]).toMatchObject({ amount_total: 11800, currency: 'eur', metadata: { bolagio_area: 'atelier', atelier_order: pending?.order_number } });

  await page.getByRole('button', { name: 'Pay' }).click();
  await expect(page).toHaveURL(/\/atelier\/checkout\/success\?session_id=cs_test_/);
  await expect(page.getByRole('heading', { name: 'Ihre Plätze sind gebucht.' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(pending!.order_number)).toBeVisible();
  // The guest's address is masked on the page.
  await expect(page.getByText('erika@example.com')).toHaveCount(0);

  const paid = await waitFor(latestOrder, (o) => o.status === 'paid');
  expect(paid.stripe_payment_intent).toMatch(/^pi_/);
  expect(asql(`select count(*) from atelier.tickets t join atelier.orders o on o.id = t.order_id where o.order_number = '${paid.order_number}' and t.status = 'valid'`)).toBe('2');
  expect(asql(`select count(distinct code) from atelier.tickets`)).toBe('2');

  // The confirmation: one email, two inline QR codes, no fabricated sender.
  const drained = await runOutbox();
  expect(drained.failed).toBe(0);
  const messages = await mail.messages();
  const confirmation = messages.find((m) => m.to[0] === 'erika@example.com');
  expect(confirmation, JSON.stringify(messages.map((m) => m.subject))).toBeTruthy();
  expect(confirmation!.subject).toContain('Ihre Tickets');
  expect(confirmation!.html).toContain(paid.order_number);
  expect(confirmation!.attachments?.filter((a) => a.content_type === 'image/png')).toHaveLength(2);
  for (const a of confirmation!.attachments ?? []) expect(confirmation!.html).toContain(`cid:${a.content_id}`);
  expect(confirmation!.html).toContain('Schulstraße 1');
  expect(asql(`select status from atelier.email_outbox where kind = 'order_confirmation'`)).toBe('sent');

  // A replayed webhook changes nothing: still two tickets, still one email.
  await atelierStripe.control('webhook', { type: 'checkout.session.completed', sessionId: paid.stripe_session_id, count: 2 });
  await runOutbox();
  expect(asql(`select count(*) from atelier.tickets`)).toBe('2');
  expect((await mail.messages()).filter((m) => m.to[0] === 'erika@example.com')).toHaveLength(1);

  // Stripe's retry of an event whose processing FAILED is processed again
  // (and stays idempotent); a retry of a processed event is acknowledged only.
  const completed = asql(`select event_id from atelier.stripe_events where type = 'checkout.session.completed' order by received_at limit 1`);
  asql(`update atelier.stripe_events set status = 'failed', last_error = 'e2e' where event_id = '${completed}'`);
  const retried = await atelierStripe.control('redeliver', { eventId: completed });
  expect(retried.delivery.status).toBe(200);
  expect(asql(`select status from atelier.stripe_events where event_id = '${completed}'`)).toBe('processed');
  const again = await atelierStripe.control('redeliver', { eventId: completed });
  expect(again.delivery.status).toBe(200);
  expect(asql(`select count(*) from atelier.tickets`)).toBe('2');
});

test('abandoning Stripe Checkout keeps nothing charged and releases the seats on expiry', async ({ page }) => {
  await page.goto(`/atelier/checkout/${EDITION}`);
  await page.getByLabel('Vorname').fill('Max');
  await page.getByLabel('Nachname').fill('Muster');
  await page.getByLabel('E-Mail für die Tickets').fill('max@example.com');
  await page.getByRole('checkbox', { name: /Ticketbedingungen/ }).check();
  await page.getByRole('button', { name: 'Zahlungspflichtig buchen' }).click();
  await expect(page.getByText('SIMULATED STRIPE CHECKOUT')).toBeVisible();

  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/atelier\/checkout\/cancelled\?edition=/);
  await expect(page.getByRole('heading', { name: 'Die Zahlung wurde abgebrochen.' })).toBeVisible();

  const held = latestOrder()!;
  expect(held.status).toBe('pending');
  await atelierStripe.control('expire', { sessionId: held.stripe_session_id });
  await waitFor(latestOrder, (o) => o.status !== 'pending');
  expect(latestOrder()!.status).toMatch(/cancelled|expired/);
  expect(asql(`select count(*) from atelier.tickets`)).toBe('0');
});

test('the browser cannot set the price, the currency or the hold, and cannot buy past capacity', async ({ request }) => {
  const base = { edition: EDITION, quantity: 1, firstName: 'A', lastName: 'B', email: 'a@example.com', locale: 'de', acceptTerms: true };
  for (const extra of [{ price: 1 }, { unit_price_cents: 1 }, { currency: 'usd' }, { holdMinutes: 600 }, { provider: 'paypal' }]) {
    const r = await request.post('/api/atelier/checkout', { data: { ...base, ...extra } });
    expect(r.status(), JSON.stringify(extra)).toBe(422);
  }
  expect(asql(`select count(*) from atelier.orders`)).toBe('0');

  resetAtelier({ capacity: 3, maxPerOrder: 6 });
  const tooMany = await request.post('/api/atelier/checkout', { data: { ...base, quantity: 4 } });
  expect(tooMany.status()).toBe(409);
  expect(asql(`select count(*) from atelier.orders`)).toBe('0');
});

test('a forged or foreign webhook is refused and changes nothing', async ({ request }) => {
  const r = await request.post('/api/atelier/webhooks/stripe', {
    headers: { 'stripe-signature': 't=1,v1=00' },
    data: { id: 'evt_forged', type: 'checkout.session.completed', data: { object: {} } },
  });
  expect(r.status()).toBe(400);
  expect(asql(`select count(*) from atelier.stripe_events`)).toBe('0');
});
