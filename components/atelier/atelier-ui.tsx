'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { atelierCopy as C } from '@/lib/atelier/content';
import { deriveAvailability } from '@/lib/atelier/availability';
import { formatEuro } from '@/lib/atelier/money';
import type { Localized, PublicEdition } from '@/lib/atelier/types';

const TZ = 'Europe/Berlin';

export function useAtelierLocale() {
  const { locale } = useI18n();
  const l: 'de' | 'en' = locale === 'en' ? 'en' : 'de';
  return { l, t: (v: Localized) => v[l] || v.de };
}

export function fmtDay(iso: string, l: 'de' | 'en'): string {
  return new Intl.DateTimeFormat(l === 'de' ? 'de-DE' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ }).format(new Date(iso));
}
export function fmtTime(iso: string, l: 'de' | 'en'): string {
  const t = new Intl.DateTimeFormat(l === 'de' ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(new Date(iso));
  return l === 'de' ? `${t} Uhr` : t;
}

/** The deployment's sales gate, as every component passes it (publicSalesGate). */
export type SalesGate = { salesPermitted: boolean };

/**
 * The seat line. Shows a number only when it is true and useful — and never
 * while the deployment's sales are closed (`gate`: the edition reads
 * "Buchung noch nicht geöffnet", A-30).
 */
export function SeatState({ edition, gate, invert = false }: { edition: PublicEdition; gate: SalesGate; invert?: boolean }) {
  const { l, t } = useAtelierLocale();
  const a = deriveAvailability(edition, new Date(), undefined, gate);
  const text =
    a.state === 'few' ? C.editions.seats(a.remaining)[l] : t(C.editions.states[a.state] ?? C.editions.states.not_on_sale);
  return (
    <span
      className="label-sm"
      data-availability={a.state}
      style={{ color: invert ? 'hsl(var(--on-dark-gold))' : a.state === 'sold_out' || a.state === 'cancelled' ? 'hsl(var(--muted-foreground))' : 'hsl(var(--champagne-dark))' }}
    >
      {text}
    </span>
  );
}

export function EditionRow({ edition, gate }: { edition: PublicEdition; gate: SalesGate }) {
  const { l, t } = useAtelierLocale();
  return (
    <li className="border-t" style={{ borderColor: 'hsl(var(--border))' }}>
      <Link
        href={`/atelier/events/${edition.slug}`}
        className="group grid grid-cols-1 gap-2 py-6 sm:grid-cols-[11rem_1fr_auto] sm:items-baseline sm:gap-8"
      >
        <span className="text-[15px] text-muted-foreground">
          <span className="block capitalize text-foreground">{fmtDay(edition.startsAt, l)}</span>
          {fmtTime(edition.startsAt, l)}
        </span>
        <span>
          <span className="display-3 group-hover:underline underline-offset-4 decoration-1">{t(edition.title)}</span>
          {edition.theme && <span className="block text-[15px] text-muted-foreground mt-1">{t(edition.theme)}</span>}
        </span>
        <span className="flex items-center gap-4 sm:justify-end">
          <span className="text-[15px] tabular-nums">{formatEuro(edition.priceCents, l)}</span>
          <SeatState edition={edition} gate={gate} />
          <ArrowRight className="hidden h-4 w-4 transition-transform duration-300 group-hover:translate-x-1 sm:block" aria-hidden="true" />
        </span>
      </Link>
    </li>
  );
}

/** A labelled placeholder block — rendered only when ATELIER_PLACEHOLDER_MEDIA is on (never production). */
export function PlaceholderMedia({ ratio = '4 / 3' }: { ratio?: string }) {
  const { t } = useAtelierLocale();
  return (
    <div
      role="img"
      aria-label={t(C.placeholder)}
      className="flex items-end p-4"
      style={{ aspectRatio: ratio, background: 'repeating-linear-gradient(135deg, hsl(var(--secondary)) 0 14px, hsl(var(--muted)) 14px 28px)', borderRadius: 'var(--radius-md)' }}
      data-placeholder="true"
    >
      <span className="label-sm text-muted-foreground">{t(C.placeholder)}</span>
    </div>
  );
}

export function FaqList({ items }: { items: { q: Localized; a: Localized }[] }) {
  const { t } = useAtelierLocale();
  return (
    <div className="divide-y border-y" style={{ borderColor: 'hsl(var(--border))' }}>
      {items.map((item) => (
        <details key={item.q.de} className="group py-5">
          <summary className="flex cursor-pointer list-none items-start justify-between gap-6 text-[17px]">
            <span>{t(item.q)}</span>
            <span aria-hidden="true" className="mt-1 text-muted-foreground transition-transform group-open:rotate-45">+</span>
          </summary>
          <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-muted-foreground">{t(item.a)}</p>
        </details>
      ))}
    </div>
  );
}

/**
 * Staging preview only (ATELIER_PREVIEW). Sticks to the bottom of the
 * viewport while Atelier content is on screen, so every screenshot and every
 * scroll position says the data is a demonstration.
 */
export function PreviewBanner() {
  const { t } = useAtelierLocale();
  return (
    <div
      role="note"
      data-atelier-preview="true"
      className="sticky bottom-0 z-40 border-t px-4 py-2.5"
      style={{ background: 'hsl(var(--ink))', borderColor: 'hsl(var(--on-dark-muted) / 0.25)' }}
    >
      <p className="container-luxury flex items-baseline justify-center gap-x-3 text-center text-[12px] leading-snug sm:text-[13px]" style={{ color: 'hsl(var(--on-dark-muted))' }}>
        <PreviewBadge invert />
        <span className="sm:hidden">{t(C.preview.bannerShort)}</span>
        <span className="hidden sm:inline">{t(C.preview.banner)}</span>
      </p>
    </div>
  );
}

export function PreviewBadge({ invert = false }: { invert?: boolean }) {
  const { t } = useAtelierLocale();
  return (
    <span
      className="label-sm inline-block border px-2 py-0.5"
      style={{
        borderColor: invert ? 'hsl(var(--on-dark-gold) / 0.6)' : 'hsl(var(--champagne-dark) / 0.6)',
        color: invert ? 'hsl(var(--on-dark-gold))' : 'hsl(var(--champagne-dark))',
        borderRadius: 'var(--radius-xs)',
      }}
    >
      {t(C.preview.badge)}
    </span>
  );
}
