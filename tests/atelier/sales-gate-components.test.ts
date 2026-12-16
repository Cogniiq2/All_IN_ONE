/**
 * A-30 in the components: nothing a guest sees reads "bookable", "few seats"
 * or a seat count while the deployment's sales are closed. Components pass
 * `publicSalesGate(data)` to deriveAvailability; the staging preview is the
 * one, labelled, demonstration exception (and never sells).
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { deriveAvailability, publicSalesGate } from '@/lib/atelier/availability';
import { EditionRow, SeatState } from '@/components/atelier/atelier-ui';
import { I18nProvider } from '@/lib/i18n';
import type { PublicEdition } from '@/lib/atelier/types';

const now = new Date();
const edition = (over: Partial<PublicEdition> = {}): PublicEdition => ({
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'atelier-session-test',
  formatCode: 'session',
  title: { de: 'Atelier Session', en: 'Atelier Session' },
  theme: null,
  description: { de: '', en: '' },
  doorsAt: new Date(now.getTime() + 9 * 86_400_000 - 1_800_000).toISOString(),
  startsAt: new Date(now.getTime() + 9 * 86_400_000).toISOString(),
  endsAt: new Date(now.getTime() + 9 * 86_400_000 + 10_800_000).toISOString(),
  capacity: 20,
  priceCents: 5900,
  currency: 'EUR',
  vatConfigured: true,
  maxPerOrder: 6,
  minimumAge: 18,
  salesOpenAt: null,
  salesCloseAt: null,
  remaining: 3,
  hero: null,
  cancelled: false,
  people: [],
  ...over,
});

function render<P extends object>(node: ComponentType<P>, props: P): string {
  return renderToStaticMarkup(createElement(I18nProvider, null, createElement(node, props)));
}

describe('publicSalesGate', () => {
  it('is closed whenever sales are closed, outside the preview', () => {
    expect(publicSalesGate({ salesOpen: false, preview: false })).toEqual({ salesPermitted: false });
    expect(publicSalesGate({ salesOpen: true, preview: false })).toEqual({ salesPermitted: true });
  });

  it('lets the labelled staging preview demonstrate the selling state', () => {
    expect(publicSalesGate({ salesOpen: false, preview: true })).toEqual({ salesPermitted: true });
  });

  it('turns a few-seats evening into "announced" with sales closed', () => {
    const a = deriveAvailability(edition(), now, undefined, publicSalesGate({ salesOpen: false, preview: false }));
    expect(a).toMatchObject({ state: 'announced', bookable: false });
  });
});

describe('SeatState and EditionRow', () => {
  it('say "Buchung noch nicht geöffnet" and show no seat count while sales are closed', () => {
    const closed = { salesPermitted: false };
    const seat = render(SeatState, { edition: edition(), gate: closed });
    expect(seat).toContain('data-availability="announced"');
    expect(seat).toContain('Buchung noch nicht geöffnet');
    expect(seat).not.toMatch(/Plätze frei|Buchbar|Wenige Plätze/);

    const row = render(EditionRow, { edition: edition({ remaining: 20 }), gate: closed });
    expect(row).toContain('data-availability="announced"');
    expect(row).not.toMatch(/Buchbar/);
  });

  it('show the honest seat line once sales are open', () => {
    const open = { salesPermitted: true };
    expect(render(SeatState, { edition: edition(), gate: open })).toContain('3 Plätze frei');
    expect(render(SeatState, { edition: edition({ remaining: 20 }), gate: open })).toContain('Buchbar');
  });

  it('still say cancelled / past whatever the gate', () => {
    const closed = { salesPermitted: false };
    expect(render(SeatState, { edition: edition({ cancelled: true }), gate: closed })).toContain('data-availability="cancelled"');
  });
});

describe('every guest-facing availability is gated', () => {
  const root = path.resolve(__dirname, '../..');
  const dirs = ['components/atelier', 'app/(site)/atelier', 'components/home'];
  const files = dirs.flatMap((d) => {
    try {
      return readdirSync(path.join(root, d), { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.tsx?$/.test(f))
        .map((f) => path.join(d, f));
    } catch {
      return [];
    }
  });

  it('passes a gate to every deriveAvailability call and to every SeatState / EditionRow', () => {
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      const src = readFileSync(path.join(root, file), 'utf8');
      for (const m of Array.from(src.matchAll(/deriveAvailability\(([^;]*?)\)(?:\.bookable)?[;)\s]/g))) {
        expect(m[1], `${file}: ${m[0]}`).toMatch(/\bgate\b|publicSalesGate/);
      }
      for (const m of Array.from(src.matchAll(/<(SeatState|EditionRow)\b[^>]*>/g))) {
        expect(m[0], file).toMatch(/gate=\{/);
      }
    }
  });
});
