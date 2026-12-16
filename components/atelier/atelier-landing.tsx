'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Section, SectionHeader } from '@/components/ui-kit/section';
import { Reveal } from '@/components/ui-kit/reveal';
import { CtaLink } from '@/components/ui-kit/cta';
import { atelierCopy as C, atelierFaq } from '@/lib/atelier/content';
import { deriveAvailability, publicSalesGate } from '@/lib/atelier/availability';
import { formatEuro } from '@/lib/atelier/money';
import type { AtelierPublicData } from '@/lib/atelier/public';
import { venueLine } from '@/lib/atelier/venue';
import { EditionRow, FaqList, PlaceholderMedia, PreviewBadge, SeatState, fmtDay, fmtTime, useAtelierLocale } from './atelier-ui';
import { WaitlistForm } from './forms';

/**
 * /atelier — Chapter III.
 *
 * Order: who/what/where with the next bookable evening above the fold →
 * formats → dates → the gallery → what is included → how the evening runs →
 * private evenings → FAQ. No reviews section: none exist yet, and none is
 * invented. No photography until real photographs exist; staging may show
 * labelled placeholders (ATELIER_PLACEHOLDER_MEDIA).
 */
export function AtelierLanding({ data }: { data: AtelierPublicData }) {
  const { l, t } = useAtelierLocale();
  const upcoming = data.editions.filter((e) => !e.cancelled);
  const gate = publicSalesGate(data);
  const next = upcoming.find((e) => deriveAvailability(e, new Date(), undefined, gate).bookable) ?? upcoming[0] ?? null;
  const included = data.formats.find((f) => f.code === 'session')?.includes ?? [];

  return (
    <>
      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      {/* Slides under the fixed, transparent navbar (as the homepage hero does). */}
      <section
        className="-mt-[70px] pt-48 pb-16 sm:pt-56 lg:-mt-[84px] lg:pt-60 lg:pb-24"
        style={{ background: 'hsl(var(--ink))' }}
      >
        <div className="container-luxury grid gap-12 lg:grid-cols-[1.25fr_1fr] lg:items-end">
          <Reveal>
            <p className="eyebrow-on-dark">{t(C.chapter)} · {C.subtitle}</p>
            <div className="rule-gold mt-4 mb-7" aria-hidden="true" />
            <h1 className="display-1" style={{ color: 'hsl(var(--on-dark))' }}>
              {C.name}
            </h1>
            <p className="mt-6 max-w-[34ch] text-[clamp(1.15rem,2.2vw,1.45rem)] leading-snug" style={{ color: 'hsl(var(--on-dark))' }}>
              {t(C.hero.headline)}
            </p>
            <p className="mt-5 max-w-[52ch] text-[16px] leading-relaxed" style={{ color: 'hsl(var(--on-dark-muted))' }}>
              {t(C.hero.lede)}
            </p>
            <p className="label-sm mt-7" style={{ color: 'hsl(var(--on-dark-gold))' }}>
              {t(C.collaboration)} · {venueLine}
            </p>
          </Reveal>

          <Reveal>
            <div className="border p-7 sm:p-8" style={{ borderColor: 'hsl(var(--on-dark-muted) / 0.28)', borderRadius: 'var(--radius-lg)' }}>
              <div className="flex items-baseline justify-between gap-4">
                <p className="eyebrow-on-dark">{t(C.hero.nextLabel)}</p>
                {data.preview && <PreviewBadge invert />}
              </div>
              {next ? (
                <div className="mt-5" data-next-edition={next.slug}>
                  <p className="display-3 capitalize" style={{ color: 'hsl(var(--on-dark))' }}>{fmtDay(next.startsAt, l)}</p>
                  <p className="mt-2 text-[15px]" style={{ color: 'hsl(var(--on-dark-muted))' }}>
                    {t(next.title)} · {fmtTime(next.startsAt, l)}
                  </p>
                  <div className="mt-6 flex items-center justify-between gap-4">
                    <span className="text-[17px] tabular-nums" style={{ color: 'hsl(var(--on-dark))' }}>{formatEuro(next.priceCents, l)}</span>
                    <SeatState edition={next} gate={gate} invert />
                  </div>
                  <div className="mt-7">
                    <CtaLink href={`/atelier/events/${next.slug}`} invert withArrow full>
                      {t(C.editions.details)}
                    </CtaLink>
                  </div>
                </div>
              ) : (
                <div className="mt-5">
                  <p className="display-3" style={{ color: 'hsl(var(--on-dark))' }}>{t(C.hero.noneYet)}</p>
                  <p className="mt-3 mb-6 text-[15px]" style={{ color: 'hsl(var(--on-dark-muted))' }}>{t(C.hero.noneYetSub)}</p>
                  <WaitlistForm enabled={data.connected} preview={data.preview} invert />
                </div>
              )}
            </div>
          </Reveal>
        </div>
      </section>

      {/* ── Formats ──────────────────────────────────────────────────────── */}
      <Section>
        <div className="container-luxury">
          <SectionHeader eyebrow={t(C.formats.eyebrow)} title={t(C.formats.title)} lede={t(C.formats.lede)} />
          {data.formats.length > 0 && (
            <div className="mt-12 grid gap-px overflow-hidden border sm:grid-cols-2" style={{ borderColor: 'hsl(var(--border))', background: 'hsl(var(--border))', borderRadius: 'var(--radius-lg)' }}>
              {data.formats.map((f) => (
                <Reveal key={f.code}>
                  <article className="h-full p-8 lg:p-10" style={{ background: 'hsl(var(--card))' }}>
                    <p className="label-sm text-muted-foreground">{C.formats.hours(f.durationMinutes)[l]}</p>
                    <h3 className="display-3 mt-3">{t(f.name)}</h3>
                    <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">{t(f.summary)}</p>
                    {f.defaultPriceCents > 0 && (
                      <p className="mt-6 text-[15px]">
                        <span className="text-[19px] tabular-nums">{formatEuro(f.defaultPriceCents, l)}</span>{' '}
                        <span className="text-muted-foreground">{t(C.formats.perPerson)}</span>
                      </p>
                    )}
                  </article>
                </Reveal>
              ))}
            </div>
          )}
        </div>
      </Section>

      {/* ── Dates ────────────────────────────────────────────────────────── */}
      <Section tone="muted" compact>
        <div className="container-luxury">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <SectionHeader eyebrow={t(C.editions.eyebrow)} title={t(C.editions.title)} />
            {upcoming.length > 3 && (
              <Link href="/atelier/events" className="link-quiet">
                {t(C.editions.all)} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>
          {upcoming.length > 0 ? (
            <ul className="mt-10 border-b" style={{ borderColor: 'hsl(var(--border))' }}>
              {upcoming.slice(0, 6).map((e) => <EditionRow key={e.id} edition={e} gate={gate} />)}
            </ul>
          ) : (
            <p className="mt-8 text-[16px] text-muted-foreground">{t(C.editions.empty)}</p>
          )}
        </div>
      </Section>

      {/* ── Galerie 26 ───────────────────────────────────────────────────── */}
      <Section>
        <div className="container-luxury grid gap-10 lg:grid-cols-2 lg:items-center">
          <SectionHeader eyebrow={t(C.gallery.eyebrow)} title={t(C.gallery.title)} lede={t(C.gallery.text)} />
          <Reveal>
            {data.placeholders ? <PlaceholderMedia /> : null}
            <p className={data.placeholders ? 'mt-6' : ''}>
              <Link href="/gallery" className="link-quiet">
                {t(C.gallery.link)} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </p>
          </Reveal>
        </div>
      </Section>

      {/* ── Included + the evening ───────────────────────────────────────── */}
      <Section tone="muted">
        <div className="container-luxury grid gap-14 lg:grid-cols-2">
          <div>
            <SectionHeader eyebrow={t(C.included.eyebrow)} title={t(C.included.title)} />
            {included.length > 0 && (
              <ul className="mt-8 space-y-3 text-[16px]">
                {included.map((i) => (
                  <li key={i.de} className="flex gap-3">
                    <span aria-hidden="true" className="mt-[0.7em] h-px w-4 shrink-0" style={{ background: 'hsl(var(--gold))' }} />
                    {t(i)}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <SectionHeader eyebrow={t(C.evening.eyebrow)} title={t(C.evening.title)} />
            <ol className="mt-8 space-y-6">
              {C.evening.steps.map((s, i) => (
                <li key={s.title.de} className="grid grid-cols-[2rem_1fr] gap-3">
                  <span className="label-sm pt-1 tabular-nums text-muted-foreground">{String(i + 1).padStart(2, '0')}</span>
                  <span>
                    <span className="block text-[17px]">{t(s.title)}</span>
                    <span className="mt-1 block text-[15px] leading-relaxed text-muted-foreground">{t(s.text)}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </Section>

      {/* ── Private ──────────────────────────────────────────────────────── */}
      <Section>
        <div className="container-luxury">
          <div className="grid gap-8 lg:grid-cols-[1.3fr_1fr] lg:items-end">
            <SectionHeader eyebrow={t(C.private.eyebrow)} title={t(C.private.title)} lede={t(C.private.text)} />
            <Reveal>
              <CtaLink href="/atelier/private-events" variant="secondary" withArrow>
                {t(C.private.cta)}
              </CtaLink>
            </Reveal>
          </div>
        </div>
      </Section>

      {/* ── FAQ ──────────────────────────────────────────────────────────── */}
      <Section tone="muted" compact>
        <div className="container-narrow">
          <SectionHeader eyebrow="FAQ" title={t(C.faqTitle)} />
          <div className="mt-10">
            <FaqList items={atelierFaq.slice(0, 5)} />
          </div>
          <p className="mt-6">
            <Link href="/atelier/faq" className="link-quiet">
              {l === 'de' ? 'Alle Fragen' : 'All questions'} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </p>
        </div>
      </Section>
    </>
  );
}
