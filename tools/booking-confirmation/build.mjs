#!/usr/bin/env node
/**
 * BoLaGio booking confirmation.
 *
 *   node tools/booking-confirmation/build.mjs                    → the reusable, self-contained form (HTML)
 *   node tools/booking-confirmation/build.mjs booking.json       → that, plus the finished A4 PDF
 *
 * Works offline and sends nothing. Needs Playwright only for the PDF step.
 * Real bookings contain guest data: keep the JSON and out/ out of git (.gitignore).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'out');
const mime = { '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
mkdirSync(out, { recursive: true });

const html = readFileSync(join(here, 'template.html'), 'utf8').replace(/\{\{asset:([\w.-]+)\}\}/g, (_, f) =>
  `data:${mime[extname(f)]};base64,${readFileSync(join(here, 'assets', f)).toString('base64')}`);
// `<` is escaped so that no value can close the script element; the function form keeps `$` literal.
const withBooking = (b) => html.replace('{{booking}}', () => JSON.stringify(b).replace(/</g, '\\u003c'));

const form = join(out, 'BoLaGio-Buchungsbestaetigung-Vorlage.html');
writeFileSync(form, withBooking(null));
console.log(form);

const input = process.argv[2];
if (input) {
  const booking = JSON.parse(readFileSync(input, 'utf8'));
  if (!booking.reference) throw new Error('Buchungsnummer (reference) fehlt.');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(withBooking(booking), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const errors = await page.evaluate(() => window.bookingErrors);
    if (errors.length) throw new Error('Nicht erstellt:\n- ' + errors.join('\n- '));
    const overflow = await page.evaluate(() => { const s = document.getElementById('sheet'); return s.scrollHeight > s.clientHeight + 1; });
    if (overflow) throw new Error('Nicht erstellt: Der Inhalt passt nicht auf eine A4-Seite.');
    const kind = booking.paymentStatus === 'paid' ? 'Buchungs-und-Zahlungsbestaetigung' : 'Buchungsbestaetigung';
    const pdf = join(out, `BoLaGio-${kind}-${booking.reference}.pdf`);
    await page.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true, tagged: true });
    console.log(pdf);
  } finally {
    await browser.close();
  }
}
