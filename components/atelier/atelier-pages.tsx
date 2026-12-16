'use client';

import Link from 'next/link';
import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Section, SectionHeader } from '@/components/ui-kit/section';
import { Reveal } from '@/components/ui-kit/reveal';
import { CtaLink } from '@/components/ui-kit/cta';
import { atelierCopy as C, atelierFaq } from '@/lib/atelier/content';
import { deriveAvailability, publicSalesGate } from '@/lib/atelier/availability';
import { formatEuro } from '@/lib/atelier/money';
import type { AtelierPublicData } from '@/lib/atelier/public';
import type { SuccessState } from '@/lib/atelier/success';
import type { PublicEdition } from '@/lib/atelier/types';
import { ATELIER_VENUE, venueLine } from '@/lib/atelier/venue';
import { EditionRow, FaqList, PlaceholderMedia, PreviewBadge, SeatState, fmtDay, fmtTime, useAtelierLocale } from './atelier-ui';
import { CheckoutForm, EnquiryForm, WaitlistForm } from './forms';

function PageHead({ eyebrow, title, lede, back }: { eyebrow: string; title: ReactNode; lede?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="pt-32 sm:pt-40">
      <div className="container-luxury">
        {back && (
          <Link href={back.href} className="link-quiet mb-8 inline-flex">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> {back.label}
          </Link>
        )}
        <SectionHeader as="h1" eyebrow={eyebrow} title={title} lede={lede} />
      </div>
    </div>
  );
}

/* ── /atelier/events ───────────────────────────────────────────────────── */
export function EventsView({ data }: { data: AtelierPublicData }) {
  const { t } = useAtelierLocale();
  return (
    <>
      <PageHead eyebrow={`${C.name} · ${C.subtitle}`} title={t(C.editions.title)} lede={t(C.formats.lede)} back={{ href: '/atelier', label: C.name }} />
      <Section compact>
        <div className="container-luxury">
          {data.editions.length > 0 ? (
            <ul className="border-b" style={{ borderColor: 'hsl(var(--border))' }}>
              {data.editions.map((e) => <EditionRow key={e.id} edition={e} gate={publicSalesGate(data)} />)}
            </ul>
          ) : (
            <div className="max-w-[640px]">
              <p className="display-3">{t(C.hero.noneYet)}</p>
              <p className="mb-8 mt-3 text-muted-foreground">{t(C.hero.noneYetSub)}</p>
              <WaitlistForm enabled={data.connected} preview={data.preview} />
            </div>
          )}
        </div>
      </Section>
    </>
  );
}

/* ── /atelier/events/[slug] ────────────────────────────────────────────── */
export function EditionView({ edition, data }: { edition: PublicEdition; data: AtelierPublicData }) {
  const { l, t } = useAtelierLocale();
  const gate = publicSalesGate(data);
  const a = deriveAvailability(edition, new Date(), undefined, gate);
  const format = data.formats.find((f) => f.code === edition.formatCode);
  const facts: [string, ReactNode][] = [
    [t(C.facts.doors), fmtTime(edition.doorsAt, l)],
    [t(C.facts.start), fmtTime(edition.startsAt, l)],
    [t(C.facts.end), fmtTime(edition.endsAt, l)],
    [t(C.facts.venue), <>{ATELIER_VENUE.name}<br />{venueLine}</>],
    [t(C.facts.price), <>{formatEuro(edition.priceCents, l)} <span className="text-muted-foreground">{t(C.formats.perPerson)}</span></>],
  ];
  return (
    <>
      <PageHead
        eyebrow={`${format ? t(format.name) : C.name} · ${fmtDay(edition.startsAt, l)}`}
        title={t(edition.title)}
        lede={edition.theme ? t(edition.theme) : undefined}
        back={{ href: '/atelier/events', label: t(C.editions.all) }}
      />
      <Section compact>
        <div className="container-luxury grid gap-12 lg:grid-cols-[1.4fr_1fr]">
          <div>
            {edition.hero ? (
              edition.hero.isPlaceholder ? <PlaceholderMedia ratio="3 / 2" /> : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={edition.hero.url} alt={t(edition.hero.alt)} className="w-full" style={{ aspectRatio: '3 / 2', objectFit: 'cover', borderRadius: 'var(--radius-md)' }} />
              )
            ) : null}
            {t(edition.description) && <p className="body-copy mt-8 whitespace-pre-line">{t(edition.description)}</p>}
            <dl className="mt-10 border-t" style={{ borderColor: 'hsl(var(--border))' }}>
              {facts.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[8rem_1fr] gap-4 border-b py-4 text-[15px]" style={{ borderColor: 'hsl(var(--border))' }}>
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {edition.minimumAge ? <p className="mt-6 text-[15px] text-muted-foreground">{t(C.facts.age(edition.minimumAge))}</p> : null}
            {edition.people.length > 0 && (
              <ul className="mt-8 space-y-3">
                {edition.people.map((p) => (
                  <li key={`${p.role}-${p.name}`} className="text-[15px]">
                    <span className="label-sm mr-3 text-muted-foreground">{t(C.facts[p.role])}</span>
                    {p.link ? <a href={p.link} rel="noopener noreferrer" target="_blank" className="underline underline-offset-2">{p.name}</a> : p.name}
                    {p.note && <span className="block text-muted-foreground">{t(p.note)}</span>}
                  </li>
                ))}
              </ul>
            )}
            {format && format.includes.length > 0 && (
              <div className="mt-10">
                <p className="eyebrow">{t(C.included.eyebrow)}</p>
                <ul className="mt-4 space-y-2 text-[15px]">
                  {format.includes.map((i) => <li key={i.de}>— {t(i)}</li>)}
                </ul>
              </div>
            )}
          </div>

          <aside className="lg:sticky lg:top-28 lg:self-start">
            <div className="card-surface-static border p-7" style={{ borderColor: 'hsl(var(--border))', borderRadius: 'var(--radius-lg)', background: 'hsl(var(--card))' }}>
              <div className="flex items-baseline justify-between gap-4">
                <span className="display-3 tabular-nums">{formatEuro(edition.priceCents, l)}</span>
                <SeatState edition={edition} gate={gate} />
              </div>
              {data.preview && <div className="mt-4"><PreviewBadge /></div>}
              <div className="mt-6">
                {a.bookable && data.salesOpen ? (
                  <CtaLink href={`/atelier/checkout/${edition.slug}`} full withArrow>{t(C.checkout.title)}</CtaLink>
                ) : a.bookable && data.preview ? (
                  <CtaLink href={`/atelier/checkout/${edition.slug}`} full withArrow>{t(C.preview.checkoutCta)}</CtaLink>
                ) : (
                  <>
                    <p className="mb-5 text-[15px] text-muted-foreground">
                      {a.state === 'sold_out' ? t(C.editions.states.sold_out) : t(C.checkout.salesClosed)} {t(C.waitlist.text)}
                    </p>
                    <WaitlistForm edition={edition.slug} enabled={data.connected && !edition.cancelled} preview={data.preview} />
                  </>
                )}
              </div>
            </div>
          </aside>
        </div>
      </Section>
    </>
  );
}

/* ── /atelier/checkout/[slug] ──────────────────────────────────────────── */
export function CheckoutView({ edition, salesOpen, termsHref, preview = false }: { edition: PublicEdition; salesOpen: boolean; termsHref: string | null; preview?: boolean }) {
  const { l, t } = useAtelierLocale();
  const bookable = deriveAvailability(edition, new Date(), undefined, publicSalesGate({ salesOpen, preview })).bookable;
  return (
    <>
      <PageHead
        eyebrow={`${fmtDay(edition.startsAt, l)} · ${fmtTime(edition.startsAt, l)}`}
        title={t(edition.title)}
        back={{ href: `/atelier/events/${edition.slug}`, label: t(C.cancelled.back) }}
      />
      <Section compact>
        <div className="container-luxury max-w-[640px]">
          <CheckoutForm edition={edition} salesOpen={salesOpen && bookable && termsHref !== null} termsHref={termsHref ?? ''} preview={preview && bookable} />
        </div>
      </Section>
    </>
  );
}

/* ── /atelier/checkout/success ─────────────────────────────────────────── */
export type { SuccessState };

export function SuccessView({ state, preview = null }: { state: SuccessState; preview?: { edition: string | null } | null }) {
  const { t } = useAtelierLocale();
  const router = useRouter();
  // Pending: re-read the server's state, never assume. Stops after ~2 minutes.
  useEffect(() => {
    if (state.kind !== 'pending' || preview) return;
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      if (n > 40) clearInterval(timer);
      else router.refresh();
    }, 3000);
    return () => clearInterval(timer);
  }, [state.kind, router, preview]);

  const title = state.kind === 'paid' ? C.success.paidTitle : state.kind === 'pending' ? C.success.pendingTitle : state.kind === 'review' ? C.success.reviewTitle : C.success.unknownTitle;
  return (
    <Section>
      <div className="container-narrow pt-16 text-center" data-order-state={state.kind}>
        <Reveal>
          <p className="eyebrow">{C.name}</p>
          <h1 className="display-2 mt-5">{t(title)}</h1>
          {state.kind === 'paid' && (
            <p className="lede mx-auto mt-6">{t(C.success.paidText)} <strong className="text-foreground">{state.email}</strong>.</p>
          )}
          {state.kind === 'pending' && <p className="lede mx-auto mt-6" role="status">{t(C.success.pendingText)}</p>}
          {state.kind === 'review' && <p className="lede mx-auto mt-6">{t(C.success.reviewText)}</p>}
          {state.kind === 'unknown' && <p className="lede mx-auto mt-6">{t(C.success.unknownText)}</p>}
          {state.kind !== 'unknown' && (
            <p className="label-sm mt-8 text-muted-foreground">
              {t(C.success.reference)}: <span className="font-mono text-foreground">{state.orderNumber}</span>
            </p>
          )}
          <div className="mt-10 flex justify-center">
            <CtaLink href="/atelier" variant="secondary">{C.name}</CtaLink>
          </div>
          {preview && <SuccessPreviewNav current={state.kind} edition={preview.edition} />}
        </Reveal>
      </div>
    </Section>
  );
}

/** Staging preview: the note, and links to every state the page can show. */
function SuccessPreviewNav({ current, edition }: { current: SuccessState['kind']; edition: string | null }) {
  const { t } = useAtelierLocale();
  const kinds: SuccessState['kind'][] = ['paid', 'pending', 'review', 'unknown'];
  const q = edition ? `&edition=${encodeURIComponent(edition)}` : '';
  return (
    <div className="mt-14 border-t pt-8 text-left" style={{ borderColor: 'hsl(var(--border))' }} data-success-preview="true">
      <div className="flex flex-wrap items-baseline gap-3">
        <PreviewBadge />
        <p className="text-[14px] leading-relaxed text-muted-foreground">{t(C.preview.successNote)}</p>
      </div>
      <p className="mt-5 flex flex-wrap items-baseline gap-x-4 gap-y-2 text-[14px]">
        <span className="label-sm text-muted-foreground">{t(C.preview.states)}</span>
        {kinds.map((k) => (
          k === current ? (
            <span key={k} aria-current="page" className="text-foreground">{t(C.preview.stateNames[k])}</span>
          ) : (
            <Link key={k} href={`/atelier/checkout/success?preview=${k}${q}`} className="underline underline-offset-2 text-muted-foreground hover:text-foreground">
              {t(C.preview.stateNames[k])}
            </Link>
          )
        ))}
      </p>
    </div>
  );
}

/* ── /atelier/checkout/cancelled ───────────────────────────────────────── */
export function CancelledView({ edition }: { edition: string | null }) {
  const { t } = useAtelierLocale();
  return (
    <Section>
      <div className="container-narrow pt-16 text-center">
        <p className="eyebrow">{C.name}</p>
        <h1 className="display-2 mt-5">{t(C.cancelled.title)}</h1>
        <p className="lede mx-auto mt-6">{t(C.cancelled.text)}</p>
        <div className="mt-10 flex justify-center">
          <CtaLink href={edition ? `/atelier/events/${edition}` : '/atelier'} variant="secondary" withArrow>{t(C.cancelled.back)}</CtaLink>
        </div>
      </div>
    </Section>
  );
}

/* ── /atelier/private-events ───────────────────────────────────────────── */
export function PrivateEventsView({ data }: { data: AtelierPublicData }) {
  const { l, t } = useAtelierLocale();
  const kinds = ['private_atelier', 'corporate_atelier', 'private_after_dark'] as const;
  return (
    <>
      <PageHead eyebrow={`${C.name} · ${t(C.private.eyebrow)}`} title={t(C.private.title)} lede={t(C.private.text)} back={{ href: '/atelier', label: C.name }} />
      <Section compact>
        <div className="container-luxury grid gap-14 lg:grid-cols-[1fr_1.4fr]">
          <div>
            <ul className="border-t" style={{ borderColor: 'hsl(var(--border))' }}>
              {kinds.map((k) => (
                <li key={k} className="flex items-baseline justify-between gap-4 border-b py-5" style={{ borderColor: 'hsl(var(--border))' }}>
                  <span className="text-[17px]">{t(C.private.kinds[k])}</span>
                  {data.privatePrices?.[k] ? (
                    <span className="text-[15px] tabular-nums text-muted-foreground">{t(C.private.fromPrice)} {formatEuro(data.privatePrices[k], l)}</span>
                  ) : null}
                </li>
              ))}
            </ul>
            {data.privatePrices && <p className="mt-4 text-[13px] text-muted-foreground">{t(C.private.priceNote)}</p>}
          </div>
          <EnquiryForm enabled={data.connected} prices={data.privatePrices} preview={data.preview} />
        </div>
      </Section>
    </>
  );
}

/* ── /atelier/gutscheine ───────────────────────────────────────────────── */
export function VouchersView() {
  const { t } = useAtelierLocale();
  return (
    <>
      <PageHead eyebrow={C.name} title={t(C.vouchers.title)} lede={t(C.vouchers.text)} back={{ href: '/atelier', label: C.name }} />
      <Section compact>
        <div className="container-luxury">
          <Link href="/atelier/private-events" className="link-quiet">
            {t(C.private.cta)} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </Section>
    </>
  );
}

/* ── /atelier/faq ──────────────────────────────────────────────────────── */
export function FaqView() {
  const { t } = useAtelierLocale();
  return (
    <>
      <PageHead eyebrow={C.name} title={t(C.faqTitle)} back={{ href: '/atelier', label: C.name }} />
      <Section compact>
        <div className="container-narrow">
          <FaqList items={atelierFaq} />
        </div>
      </Section>
    </>
  );
}
