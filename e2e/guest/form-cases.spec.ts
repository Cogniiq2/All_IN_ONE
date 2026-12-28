/**
 * G18–G20 · The form itself: validation, the party-size clamp, and a
 * guest who abandons a held booking and starts over.
 */

import { expect, test, type Page } from '@playwright/test';
import { createOrder, driveToPayment, fillContact, futureStay, installFakePayPal, isolateClient, next, openBooking, pickDates, resetAll, sql, sync, waitForIntent } from '../support';

test.beforeEach(async ({ page }) => {
  await resetAll();
  await isolateClient(page);
  await installFakePayPal(page);
});

test('G18 · contact validation stops the guest before any request: bad email, no intent', async ({ page }) => {
  await openBooking(page);
  await next(page);
  await pickDates(page, futureStay(66, 2));
  await expect(page.getByText('Gesamtpreis')).toBeVisible();
  await next(page);
  await fillContact(page, { name: 'A', email: 'not-an-email', phone: '12' });
  await next(page);
  await expect(page.getByRole('heading', { name: 'Wie erreichen wir Sie?' })).toBeVisible();
  await expect(page.locator('#bk-email')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#bk-name')).toHaveAttribute('aria-invalid', 'true');
  expect(sql(`select count(*) from bolagio_booking_intents`)).toBe('0');
});

test('G19 · the party-size stepper clamps at the residence maximum and never below one', async ({ page }) => {
  const max = Number(sql(`select coalesce(max_guests, 4) from bolagio_units where slug='schulstrasse-i'`));
  await openBooking(page);
  const more = page.getByRole('button', { name: 'Mehr', exact: true });
  const fewer = page.getByRole('button', { name: 'Weniger', exact: true });
  for (let i = 0; i < max + 2; i += 1) {
    if (await more.isDisabled()) break;
    await more.click();
  }
  await expect(more).toBeDisabled();
  for (let i = 0; i < max + 2; i += 1) {
    if (await fewer.isDisabled()) break;
    await fewer.click();
  }
  await expect(fewer).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Weiter' })).toBeEnabled();
});

test('G20 · a guest abandons a held booking and starts again: their own nights are free to them, and only to them', async ({ page, browser }) => {
  const stay = futureStay(68, 2);
  const first = await driveToPayment(page, { stay });
  await createOrder(page);
  await sync();

  /** Is the arrival day shown as taken in this browser? */
  const takenIn = async (p: Page) => {
    await openBooking(p);
    await next(p);
    await expect(p.getByRole('heading', { name: 'Wann möchten Sie kommen?' })).toBeVisible();
    const [y, m, d] = stay.arrival.split('-');
    const day = p.getByRole('button', { name: new RegExp(`^${d}\\.${m}\\.${y}`) });
    for (let i = 0; i < 4 && !(await day.count()); i += 1) await p.getByRole('button', { name: 'Nächster Monat' }).click();
    return /belegt/.test((await day.getAttribute('aria-label')) ?? '');
  };

  // Somebody else: the nights are held.
  const other = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  expect(await takenIn(await other.newPage())).toBe(true);
  await other.close();

  // The same guest, after closing the dialog and reloading: their hold is given back first.
  await page.keyboard.press('Escape');
  await page.reload();
  expect(await takenIn(page)).toBe(false);
  await waitForIntent(first, (r) => r.status === 'released');
  expect(sql(`select count(*) from bolagio_booking_intents where payment_status = 'paid'`)).toBe('0');
});
