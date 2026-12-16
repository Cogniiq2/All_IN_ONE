'use client';

import Link from 'next/link';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { atelierCopy as C } from '@/lib/atelier/content';
import { formatEuro } from '@/lib/atelier/money';
import type { PublicEdition } from '@/lib/atelier/types';
import { useAtelierLocale } from './atelier-ui';
import { useTurnstile } from '@/components/shared/turnstile';
import { TURNSTILE_ACTIONS } from '@/lib/security/turnstile';

// Kept here rather than imported from lib/atelier/forms.ts, so zod stays out of the browser bundle.
const ENQUIRY_KINDS = ['private_atelier', 'corporate_atelier', 'private_after_dark', 'other'] as const;

/**
 * Atelier forms. Each posts JSON to its own /api/atelier/* route and shows
 * the server's answer — never a success the server did not give.
 * None sends a price: the checkout sends edition + seats + who.
 */

type Status = { kind: 'idle' } | { kind: 'sending' } | { kind: 'done' } | { kind: 'error'; message: string };

const field =
  'w-full border bg-transparent px-4 py-3 text-[15px] outline-none transition-colors focus-visible:border-[hsl(var(--focus-ring))] focus-visible:ring-2 focus-visible:ring-[hsl(var(--focus-ring)/0.25)]';
const fieldStyle = { borderColor: 'hsl(var(--input))', borderRadius: 'var(--radius-sm)' } as const;

function Field({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor: string }) {
  return (
    <label htmlFor={htmlFor} className="block">
      <span className="label-sm mb-2 block text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Honeypot() {
  return (
    <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
      <label>
        Website
        <input type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
      </label>
    </div>
  );
}

function Notice({ status }: { status: Status }) {
  if (status.kind !== 'error') return null;
  return (
    <p role="alert" className="text-[14px]" style={{ color: 'hsl(var(--destructive))' }}>
      {status.message}
    </p>
  );
}

/** Staging preview: the form is shown, its submit is switched off, nothing leaves the page. */
function PreviewNote({ invert = false }: { invert?: boolean }) {
  const { t } = useAtelierLocale();
  return (
    <p role="note" data-form-preview="true" className="text-[13px]" style={{ color: invert ? 'hsl(var(--on-dark-gold))' : 'hsl(var(--champagne-dark))' }}>
      {t(C.preview.formNote)}
    </p>
  );
}

async function post(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: any }> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
}

/* ── Waitlist ──────────────────────────────────────────────────────────── */

export function WaitlistForm({ edition, enabled, invert = false, preview = false }: { edition?: string; enabled: boolean; invert?: boolean; preview?: boolean }) {
  const { l, t } = useAtelierLocale();
  const id = useId();
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const ts = useTurnstile(TURNSTILE_ACTIONS.atelierWaitlist, l);

  if (!enabled && !preview) {
    return <p className="text-[15px]" style={{ color: invert ? 'hsl(var(--on-dark-muted))' : undefined }}>{t(C.waitlist.unavailable)}</p>;
  }
  if (status.kind === 'done') {
    return <p role="status" className="text-[15px]" style={{ color: invert ? 'hsl(var(--on-dark))' : undefined }}>{t(C.waitlist.done)}</p>;
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (preview) return;
    if (!ts.ready) return ts.nudge();
    const f = new FormData(e.currentTarget);
    setStatus({ kind: 'sending' });
    const r = await post('/api/atelier/waitlist', {
      ...(edition ? { edition } : {}),
      name: String(f.get('name') ?? ''),
      email: String(f.get('email') ?? ''),
      quantity: 1,
      locale: l,
      consent: f.get('consent') === 'on',
      website: String(f.get('website') ?? ''),
      ...(ts.token ? { turnstile: ts.token } : {}),
    }).catch(() => ({ ok: false, status: 0, data: {} }));
    if (!r.ok) ts.reset();
    setStatus(r.ok ? { kind: 'done' } : { kind: 'error', message: t(r.status === 422 ? C.checkout.errors.invalid : r.status === 429 ? C.checkout.errors.rate : C.checkout.errors.generic) });
  }

  const tone = invert ? { color: 'hsl(var(--on-dark))', borderColor: 'hsl(var(--on-dark-muted) / 0.5)' } : fieldStyle;
  return (
    <form onSubmit={submit} className="relative grid gap-4 sm:grid-cols-2" noValidate={false}>
      <Honeypot />
      <Field label={t(C.waitlist.name)} htmlFor={`${id}-n`}>
        <input id={`${id}-n`} name="name" required maxLength={120} autoComplete="name" className={field} style={{ ...fieldStyle, ...tone }} />
      </Field>
      <Field label={t(C.waitlist.email)} htmlFor={`${id}-e`}>
        <input id={`${id}-e`} name="email" type="email" required maxLength={200} autoComplete="email" className={field} style={{ ...fieldStyle, ...tone }} />
      </Field>
      <label className="flex items-start gap-3 text-[14px] sm:col-span-2" style={{ color: invert ? 'hsl(var(--on-dark-muted))' : 'hsl(var(--muted-foreground))' }}>
        <input type="checkbox" name="consent" required className="mt-1 h-4 w-4 shrink-0" />
        <span>
          {t(C.waitlist.consent)}{' '}
          <Link href="/datenschutz" className="underline underline-offset-2">{l === 'de' ? 'Datenschutz' : 'Privacy'}</Link>
        </span>
      </label>
      {!preview && ts.widget && <div className="sm:col-span-2">{ts.widget}</div>}
      <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
        <button type="submit" disabled={preview || status.kind === 'sending'} className={invert ? 'cta-primary-invert' : 'cta-primary'}>
          {t(C.waitlist.submit)}
        </button>
        {preview ? <PreviewNote invert={invert} /> : <Notice status={status} />}
      </div>
    </form>
  );
}

/* ── Private enquiry ───────────────────────────────────────────────────── */

export function EnquiryForm({ enabled, prices, preview = false }: { enabled: boolean; prices: Record<string, number> | null; preview?: boolean }) {
  const { l, t } = useAtelierLocale();
  const id = useId();
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const ts = useTurnstile(TURNSTILE_ACTIONS.atelierEnquiry, l);

  if (!enabled && !preview) return <p className="text-[15px] text-muted-foreground">{t(C.waitlist.unavailable)}</p>;
  if (status.kind === 'done') {
    return <p role="status" className="display-3">{l === 'de' ? 'Danke. Wir melden uns persönlich mit einem Vorschlag.' : 'Thank you. We will reply personally with a proposal.'}</p>;
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (preview) return;
    if (!ts.ready) return ts.nudge();
    const f = new FormData(e.currentTarget);
    setStatus({ kind: 'sending' });
    const r = await post('/api/atelier/enquiry', {
      kind: String(f.get('kind') ?? 'other'),
      groupSize: Number(f.get('groupSize') ?? 0),
      preferredDate: String(f.get('preferredDate') ?? ''),
      name: String(f.get('name') ?? ''),
      email: String(f.get('email') ?? ''),
      phone: String(f.get('phone') ?? ''),
      company: String(f.get('company') ?? ''),
      message: String(f.get('message') ?? ''),
      locale: l,
      consent: f.get('consent') === 'on',
      website: String(f.get('website') ?? ''),
      ...(ts.token ? { turnstile: ts.token } : {}),
    }).catch(() => ({ ok: false, status: 0, data: {} }));
    if (!r.ok) ts.reset();
    setStatus(r.ok ? { kind: 'done' } : { kind: 'error', message: t(r.status === 422 ? C.checkout.errors.invalid : r.status === 429 ? C.checkout.errors.rate : C.checkout.errors.generic) });
  }

  return (
    <form onSubmit={submit} className="relative grid gap-5 sm:grid-cols-2">
      <Honeypot />
      <Field label={l === 'de' ? 'Art des Abends' : 'Type of evening'} htmlFor={`${id}-k`}>
        <select id={`${id}-k`} name="kind" className={field} style={fieldStyle} defaultValue="private_atelier">
          {ENQUIRY_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(C.private.kinds[k])}
              {prices?.[k] ? ` · ${t(C.private.fromPrice)} ${formatEuro(prices[k], l)}` : ''}
            </option>
          ))}
        </select>
      </Field>
      <Field label={l === 'de' ? 'Gruppengröße' : 'Group size'} htmlFor={`${id}-g`}>
        <input id={`${id}-g`} name="groupSize" type="number" min={1} max={200} required inputMode="numeric" className={field} style={fieldStyle} />
      </Field>
      <Field label={l === 'de' ? 'Wunschtermin (optional)' : 'Preferred date (optional)'} htmlFor={`${id}-d`}>
        <input id={`${id}-d`} name="preferredDate" type="date" className={field} style={fieldStyle} />
      </Field>
      <Field label={l === 'de' ? 'Firma (optional)' : 'Company (optional)'} htmlFor={`${id}-c`}>
        <input id={`${id}-c`} name="company" maxLength={160} autoComplete="organization" className={field} style={fieldStyle} />
      </Field>
      <Field label={l === 'de' ? 'Name' : 'Name'} htmlFor={`${id}-n`}>
        <input id={`${id}-n`} name="name" required maxLength={120} autoComplete="name" className={field} style={fieldStyle} />
      </Field>
      <Field label={l === 'de' ? 'E-Mail' : 'Email'} htmlFor={`${id}-e`}>
        <input id={`${id}-e`} name="email" type="email" required maxLength={200} autoComplete="email" className={field} style={fieldStyle} />
      </Field>
      <Field label={l === 'de' ? 'Telefon (optional)' : 'Phone (optional)'} htmlFor={`${id}-p`}>
        <input id={`${id}-p`} name="phone" type="tel" maxLength={40} autoComplete="tel" className={field} style={fieldStyle} />
      </Field>
      <div className="sm:col-span-2">
        <Field label={l === 'de' ? 'Was sollten wir wissen? (optional)' : 'Anything we should know? (optional)'} htmlFor={`${id}-m`}>
          <textarea id={`${id}-m`} name="message" rows={4} maxLength={4000} className={field} style={fieldStyle} />
        </Field>
      </div>
      {prices && <p className="text-[13px] text-muted-foreground sm:col-span-2">{t(C.private.priceNote)}</p>}
      <label className="flex items-start gap-3 text-[14px] text-muted-foreground sm:col-span-2">
        <input type="checkbox" name="consent" required className="mt-1 h-4 w-4 shrink-0" />
        <span>
          {l === 'de'
            ? 'Ich bin einverstanden, dass BoLaGio meine Angaben zur Bearbeitung dieser Anfrage verwendet.'
            : 'I agree that BoLaGio uses my details to handle this enquiry.'}{' '}
          <Link href="/datenschutz" className="underline underline-offset-2">{l === 'de' ? 'Datenschutz' : 'Privacy'}</Link>
        </span>
      </label>
      {!preview && ts.widget && <div className="sm:col-span-2">{ts.widget}</div>}
      <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
        <button type="submit" disabled={preview || status.kind === 'sending'} className="cta-primary">{l === 'de' ? 'Anfrage senden' : 'Send enquiry'}</button>
        {preview ? <PreviewNote /> : <Notice status={status} />}
      </div>
    </form>
  );
}

/* ── Checkout ──────────────────────────────────────────────────────────── */

export function CheckoutForm({ edition, salesOpen, termsHref, preview = false }: { edition: PublicEdition; salesOpen: boolean; termsHref: string; preview?: boolean }) {
  const { l, t } = useAtelierLocale();
  const router = useRouter();
  const id = useId();
  const max = Math.max(1, Math.min(edition.maxPerOrder, edition.remaining));
  const [quantity, setQuantity] = useState(1);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  if (!salesOpen && !preview) return <p className="text-[15px] text-muted-foreground" data-sales="closed">{t(C.checkout.salesClosed)}</p>;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (preview) {
      // Walkthrough only: no request, no order, no payment. Nothing typed is carried along.
      router.push(`/atelier/checkout/success?preview=paid&edition=${encodeURIComponent(edition.slug)}&quantity=${quantity}`);
      return;
    }
    const f = new FormData(e.currentTarget);
    setStatus({ kind: 'sending' });
    const r = await post('/api/atelier/checkout', {
      edition: edition.slug,
      quantity,
      firstName: String(f.get('firstName') ?? ''),
      lastName: String(f.get('lastName') ?? ''),
      email: String(f.get('email') ?? ''),
      locale: l,
      acceptTerms: f.get('terms') === 'on',
      marketingConsent: f.get('marketing') === 'on',
      website: String(f.get('website') ?? ''),
    }).catch(() => ({ ok: false, status: 0, data: {} }));
    if (r.ok && typeof r.data?.url === 'string' && isCheckoutRedirect(r.data.url)) {
      window.location.assign(r.data.url);
      return;
    }
    const code = r.data?.error;
    setStatus({
      kind: 'error',
      message: t(
        code === 'capacity' ? C.checkout.errors.capacity
        : code === 'invalid_input' || code === 'quantity_limit' ? C.checkout.errors.invalid
        : code === 'rate_limited' ? C.checkout.errors.rate
        : code === 'not_on_sale' || code === 'sales_closed' || code === 'terms_not_configured' || code === 'vat_not_configured' ? C.checkout.errors.closed
        : C.checkout.errors.generic,
      ),
    });
  }

  return (
    <form onSubmit={submit} className="relative grid gap-5" data-sales={preview ? 'preview' : 'open'}>
      <Honeypot />
      {preview && <PreviewNoteBlock text={t(C.preview.checkoutNote)} />}
      <Field label={t(C.checkout.quantity)} htmlFor={`${id}-q`}>
        <select id={`${id}-q`} value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} className={field} style={fieldStyle}>
          {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={t(C.checkout.firstName)} htmlFor={`${id}-f`}>
          <input id={`${id}-f`} name="firstName" required maxLength={120} autoComplete="given-name" className={field} style={fieldStyle} />
        </Field>
        <Field label={t(C.checkout.lastName)} htmlFor={`${id}-l`}>
          <input id={`${id}-l`} name="lastName" required maxLength={120} autoComplete="family-name" className={field} style={fieldStyle} />
        </Field>
      </div>
      <Field label={t(C.checkout.email)} htmlFor={`${id}-e`}>
        <input id={`${id}-e`} name="email" type="email" required maxLength={200} autoComplete="email" className={field} style={fieldStyle} />
      </Field>
      {/* Display only: the server charges what the database says. */}
      <div className="flex items-baseline justify-between border-t pt-4" style={{ borderColor: 'hsl(var(--border))' }}>
        <span className="label-sm text-muted-foreground">{t(C.checkout.total)}</span>
        <span className="display-3 tabular-nums">{formatEuro(edition.priceCents * quantity, l)}</span>
      </div>
      <p className="-mt-3 text-right text-[13px] text-muted-foreground">{t(C.formats.perPerson)}: {formatEuro(edition.priceCents, l)}</p>
      <label className="flex items-start gap-3 text-[14px]">
        <input type="checkbox" name="terms" required className="mt-1 h-4 w-4 shrink-0" />
        <span>
          {t(C.checkout.terms.before)}
          {termsHref ? (
            <a href={termsHref} target="_blank" rel="noopener" className="underline underline-offset-2">
              {t(C.checkout.terms.link)}
            </a>
          ) : (
            <>{t(C.checkout.terms.link)}{t(C.preview.termsPending)}</>
          )}
          {t(C.checkout.terms.after)}
        </span>
      </label>
      <p className="text-[13px] text-muted-foreground">{t(C.checkout.withdrawal)}</p>
      <label className="flex items-start gap-3 text-[14px] text-muted-foreground">
        <input type="checkbox" name="marketing" className="mt-1 h-4 w-4 shrink-0" />
        <span>{t(C.checkout.marketing)}</span>
      </label>
      <button type="submit" disabled={status.kind === 'sending'} className="cta-primary w-full justify-center">
        {preview ? t(C.preview.pay) : t(C.checkout.pay)}
      </button>
      {!preview && <p className="text-[13px] text-muted-foreground">{t(C.checkout.payNote)}</p>}
      <Notice status={status} />
    </form>
  );
}

function PreviewNoteBlock({ text }: { text: string }) {
  return (
    <p role="note" data-form-preview="true" className="border-l-2 py-1 pl-4 text-[14px] leading-relaxed" style={{ borderColor: 'hsl(var(--champagne-dark))', color: 'hsl(var(--foreground))' }}>
      {text}
    </p>
  );
}

/** Stripe's hosted Checkout; plain http only to a loopback host (the local simulator). */
function isCheckoutRedirect(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'));
  } catch {
    return false;
  }
}
