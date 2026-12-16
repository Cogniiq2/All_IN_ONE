'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { ActionButton, ActionForm, ResultNotice } from '@/components/admin/finance/controls';
import * as A from '@/lib/atelier/admin-actions';
import type { ActionResult, CheckInOutcome } from '@/lib/atelier/admin-actions';

type R = ActionResult<Record<string, unknown>>;

/* ── Edition form ──────────────────────────────────────────────────────── */

export interface EditionDefaults {
  id?: string;
  updated_at?: string;
  slug?: string;
  format_code?: string;
  title_de?: string;
  title_en?: string;
  theme_de?: string;
  theme_en?: string;
  description_de?: string;
  description_en?: string;
  doors_at?: string;
  starts_at?: string;
  ends_at?: string;
  capacity?: string;
  price?: string;
  vat?: string;
  max_per_order?: string;
  minimum_age?: string;
  sales_open_at?: string;
  sales_close_at?: string;
}

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className="bc-field" style={wide ? { gridColumn: '1 / -1' } : undefined}>
      <span className="bc-label">{label}</span>
      {children}
    </label>
  );
}

export function EditionForm({ defaults, formats, hasPayers }: { defaults: EditionDefaults; formats: Array<{ code: string; nameDe: string; active: boolean }>; hasPayers: boolean }) {
  const router = useRouter();
  const editing = Boolean(defaults.id);
  return (
    <ActionForm
      action={A.saveEditionAction as (fd: FormData) => Promise<R>}
      submitLabel={editing ? 'Save changes' : 'Create draft'}
      resetOnSuccess={!editing}
      success={(r) => {
        if (!editing && typeof r.id === 'string') router.push(`/admin/atelier/editions/${r.id}`);
        return editing ? `Saved.${r.notified ? ` ${r.notified} guest(s) will be emailed about the change.` : ''}` : 'Draft created.';
      }}
    >
      {defaults.id && <input type="hidden" name="id" value={defaults.id} />}
      {defaults.updated_at && <input type="hidden" name="updated_at" value={defaults.updated_at} />}
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
        <Field label="Address (slug) — /atelier/events/…"><input name="slug" className="bc-input" required defaultValue={defaults.slug} placeholder="atelier-session-2027-01-15" /></Field>
        <Field label="Format">
          <select name="format_code" className="bc-input" defaultValue={defaults.format_code ?? formats.find((f) => f.active)?.code}>
            {formats.map((f) => <option key={f.code} value={f.code}>{f.nameDe}{f.active ? '' : ' (inactive)'}</option>)}
          </select>
        </Field>
        <Field label="Title (DE)"><input name="title_de" className="bc-input" required maxLength={160} defaultValue={defaults.title_de} /></Field>
        <Field label="Title (EN, optional)"><input name="title_en" className="bc-input" maxLength={160} defaultValue={defaults.title_en} /></Field>
        <Field label="Theme (DE, optional)"><input name="theme_de" className="bc-input" maxLength={160} defaultValue={defaults.theme_de} /></Field>
        <Field label="Theme (EN, optional)"><input name="theme_en" className="bc-input" maxLength={160} defaultValue={defaults.theme_en} /></Field>
        <Field label="Doors (Bayreuth time)"><input type="datetime-local" name="doors_at" className="bc-input" defaultValue={defaults.doors_at} /></Field>
        <Field label="Start (Bayreuth time)"><input type="datetime-local" name="starts_at" className="bc-input" required defaultValue={defaults.starts_at} /></Field>
        <Field label="End (Bayreuth time)"><input type="datetime-local" name="ends_at" className="bc-input" required defaultValue={defaults.ends_at} /></Field>
        <Field label="Capacity (seats)"><input name="capacity" className="bc-input" inputMode="numeric" required defaultValue={defaults.capacity ?? '20'} /></Field>
        <Field label="Price per seat, € incl. VAT"><input name="price" className="bc-input" inputMode="decimal" required defaultValue={defaults.price} placeholder="59,00" /></Field>
        <Field label="VAT % (set with the Steuerberater)"><input name="vat" className="bc-input" inputMode="decimal" defaultValue={defaults.vat} placeholder="not set" /></Field>
        <Field label="Max. seats per order"><input name="max_per_order" className="bc-input" inputMode="numeric" defaultValue={defaults.max_per_order ?? '6'} /></Field>
        <Field label="Minimum age (optional)"><input name="minimum_age" className="bc-input" inputMode="numeric" defaultValue={defaults.minimum_age} /></Field>
        <Field label="Sales open (optional)"><input type="datetime-local" name="sales_open_at" className="bc-input" defaultValue={defaults.sales_open_at} /></Field>
        <Field label="Sales close (optional)"><input type="datetime-local" name="sales_close_at" className="bc-input" defaultValue={defaults.sales_close_at} /></Field>
        <Field label="Description (DE)" wide><textarea name="description_de" className="bc-input" rows={4} maxLength={4000} defaultValue={defaults.description_de} /></Field>
        <Field label="Description (EN, optional)" wide><textarea name="description_en" className="bc-input" rows={3} maxLength={4000} defaultValue={defaults.description_en} /></Field>
        {hasPayers && (
          <Field label="If you change the time: the message paying guests receive" wide>
            <textarea name="change_note" className="bc-input" rows={2} maxLength={600} placeholder="Wir beginnen eine halbe Stunde später, um 19:30 Uhr …" />
          </Field>
        )}
      </div>
    </ActionForm>
  );
}

/* ── Lifecycle ─────────────────────────────────────────────────────────── */

export function EditionLifecycle({ id, slug, status, mayPublish, mayEdit }: { id: string; slug: string; status: string; mayPublish: boolean; mayEdit: boolean }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<R | null>(null);
  const router = useRouter();
  const run = (fn: () => Promise<R>) => start(async () => { const r = await fn(); setResult(r); if (r.ok) router.refresh(); });
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {mayPublish && status === 'draft' && (
          <button type="button" className="bc-btn primary" disabled={pending} onClick={() => { if (window.confirm('Publish this evening? Guests can buy seats as soon as sales are open on this deployment.')) run(() => A.setEditionStatusAction(id, 'published') as Promise<R>); }}>Publish</button>
        )}
        {mayPublish && status === 'published' && (
          <button type="button" className="bc-btn" disabled={pending} onClick={() => run(() => A.setEditionStatusAction(id, 'draft') as Promise<R>)}>Unpublish</button>
        )}
        {mayPublish && (status === 'draft' || status === 'published') && (
          <button type="button" className="bc-btn quiet" disabled={pending} onClick={() => {
            const typed = window.prompt(`Cancel this evening? Holds are released and every paying guest is emailed. Refunds are NOT sent automatically — request them per order.\n\nType ${slug} to confirm.`);
            if (typed === null) return;
            const reason = window.prompt('The reason guests will read in their email:');
            if (!reason) return;
            run(() => A.cancelEditionAction(id, typed, reason) as Promise<R>);
          }}>Cancel evening…</button>
        )}
      </div>
      <ResultNotice result={result} success={(r) => ('guestsNotified' in r ? <CancelSummary r={r} /> : 'Done.')} />
      {mayEdit && (
        <details className="bc-details">
          <summary>Duplicate as a new draft</summary>
          <ActionForm action={A.duplicateEditionAction as (fd: FormData) => Promise<R>} submitLabel="Duplicate" success={(r) => { if (typeof r.id === 'string') router.push(`/admin/atelier/editions/${r.id}`); return 'Draft created; artists and DJs are copied unconfirmed.'; }}>
            <input type="hidden" name="id" value={id} />
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
              <Field label="New address (slug)"><input name="slug" className="bc-input" required /></Field>
              <Field label="New start (Bayreuth time)"><input type="datetime-local" name="starts_at" className="bc-input" required /></Field>
            </div>
          </ActionForm>
        </details>
      )}
    </div>
  );
}

/** The cancel result, including the open Stripe Checkout sessions it could and could not expire. */
function CancelSummary({ r }: { r: Record<string, unknown> }) {
  const n = (k: string) => (typeof r[k] === 'number' ? (r[k] as number) : 0);
  const failed = n('sessionsFailed');
  return (
    <>
      Cancelled. {n('releasedHolds')} hold(s) released, {n('guestsNotified')} guest(s) will be emailed, {n('sessionsExpired')} open checkout session(s) expired at Stripe.
      {failed > 0 ? <strong> {failed} checkout session(s) could not be expired — a guest could still pay; watch for orders in review.</strong> : null} Request refunds per order below.
    </>
  );
}

/* ── People ────────────────────────────────────────────────────────────── */

export function PersonRowActions({ id, confirmed, mayEdit }: { id: string; confirmed: boolean; mayEdit: boolean }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<R | null>(null);
  const router = useRouter();
  if (!mayEdit) return null;
  const run = (fn: () => Promise<R>) => start(async () => { const r = await fn(); setResult(r); if (r.ok) router.refresh(); });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={`bc-btn sm ${confirmed ? '' : 'primary'}`} disabled={pending} onClick={() => run(() => A.setPersonConfirmedAction(id, !confirmed) as Promise<R>)}>
        {confirmed ? 'Mark unconfirmed' : 'Confirm booking'}
      </button>
      <button type="button" className="bc-btn sm quiet" disabled={pending} onClick={() => { if (window.confirm('Remove this person from the evening?')) run(() => A.removePersonAction(id) as Promise<R>); }}>Remove</button>
      <ResultNotice result={result} success={() => 'Saved.'} />
    </div>
  );
}

export function PersonForm({ editionId }: { editionId: string }) {
  return (
    <ActionForm action={A.savePersonAction as (fd: FormData) => Promise<R>} submitLabel="Add" success={() => 'Added — unconfirmed until you confirm the booking.'}>
      <input type="hidden" name="edition_id" value={editionId} />
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        <Field label="Role">
          <select name="role" className="bc-input" defaultValue="artist">
            <option value="artist">Artist (guidance)</option>
            <option value="dj">Guest DJ</option>
            <option value="host">Host</option>
          </select>
        </Field>
        <Field label="Name"><input name="name" className="bc-input" required maxLength={120} /></Field>
        <Field label="Link (https, optional)"><input name="link" className="bc-input" maxLength={300} /></Field>
        <Field label="Note (DE, optional)"><input name="note_de" className="bc-input" maxLength={300} /></Field>
      </div>
    </ActionForm>
  );
}

/* ── Media ─────────────────────────────────────────────────────────────── */

export function MediaForm({ editionId, placeholdersAllowed }: { editionId: string; placeholdersAllowed: boolean }) {
  return (
    <ActionForm action={A.addMediaAction as (fd: FormData) => Promise<R>} submitLabel="Add image" success={() => 'Image registered.'}>
      <input type="hidden" name="edition_id" value={editionId} />
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
        <Field label="Image address (/images/… or https://…)" wide><input name="url" className="bc-input" required /></Field>
        <Field label="Alt text (DE)"><input name="alt_de" className="bc-input" required maxLength={300} /></Field>
        <Field label="Alt text (EN)"><input name="alt_en" className="bc-input" maxLength={300} /></Field>
        <Field label="Credit (optional)"><input name="credit" className="bc-input" maxLength={160} /></Field>
      </div>
      <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" name="consent_confirmed" /> Everyone recognisable in this photo agreed to its use on the website.</label>
      {placeholdersAllowed && <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" name="is_placeholder" /> Staging placeholder (labelled on the page; refused in production).</label>}
    </ActionForm>
  );
}

export function HeroButton({ editionId, mediaId, current, mayEdit }: { editionId: string; mediaId: string; current: boolean; mayEdit: boolean }) {
  if (!mayEdit) return current ? <span className="bc-badge" data-tone="positive">Cover</span> : null;
  return (
    <ActionButton
      className={`bc-btn sm ${current ? '' : 'primary'}`}
      label={current ? 'Remove as cover' : 'Use as cover'}
      run={() => A.setHeroAction(editionId, current ? null : mediaId) as Promise<R>}
      success={() => 'Saved.'}
    />
  );
}

/* ── Orders and refunds ────────────────────────────────────────────────── */

export function RefundControls({ order, refundsEnabled }: {
  order: { id: string; orderNumber: string; status: string; refunds: Array<{ id: string; status: string; stripeRefundId: string | null }> };
  refundsEnabled: boolean;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<R | null>(null);
  const router = useRouter();
  const run = (fn: () => Promise<R>) => start(async () => { const r = await fn(); setResult(r); router.refresh(); });
  const open = order.refunds.find((r) => r.status === 'requested' && !r.stripeRefundId);
  const refundable = ['paid', 'requires_review'].includes(order.status);
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap gap-2">
        {refundable && !open && (
          <button type="button" className="bc-btn sm" disabled={pending || !refundsEnabled} title={refundsEnabled ? undefined : 'ATELIER_REFUNDS_ENABLED is off on this deployment'} onClick={() => {
            const typed = window.prompt(`Refund the full remaining amount of ${order.orderNumber} through Stripe? Tickets are voided only when Stripe confirms the refund.\n\nType ${order.orderNumber} to confirm.`);
            if (typed === null) return;
            const reason = window.prompt('Reason (for the record):');
            if (!reason) return;
            run(() => A.requestRefundAction(order.id, typed, reason) as Promise<R>);
          }}>Refund…</button>
        )}
        {open && (
          <>
            <button type="button" className="bc-btn sm primary" disabled={pending} onClick={() => run(() => A.retryRefundAction(open.id) as Promise<R>)}>Retry refund (safe)</button>
            <button type="button" className="bc-btn sm quiet" disabled={pending} onClick={() => {
              const reason = window.prompt('Withdraw the request? Only if Stripe shows NO refund for this payment. Reason:');
              if (reason) run(() => A.withdrawRefundAction(open.id, reason) as Promise<R>);
            }}>Withdraw…</button>
          </>
        )}
      </div>
      <ResultNotice result={result} success={(r) => (typeof r.message === 'string' ? r.message : 'Done.')} />
    </div>
  );
}

/* ── The door ──────────────────────────────────────────────────────────── */

const RESULT_TEXT: Record<CheckInOutcome['result'], { title: string; tone: 'positive' | 'caution' | 'critical' }> = {
  admitted: { title: 'Admitted', tone: 'positive' },
  duplicate: { title: 'Already checked in', tone: 'caution' },
  wrong_edition: { title: 'Ticket is for another evening', tone: 'critical' },
  void: { title: 'Ticket is void (refunded or cancelled)', tone: 'critical' },
  not_paid: { title: 'Order is not paid (or a refund is in progress)', tone: 'critical' },
  unknown: { title: 'Unknown code', tone: 'critical' },
};

interface BarcodeDetectorLike { detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>> }

export function DoorCheckIn({ editions }: { editions: Array<{ id: string; title: string; startsAt: string }> }) {
  const [editionId, setEditionId] = useState(editions[0]?.id ?? '');
  const [code, setCode] = useState('');
  const [outcome, setOutcome] = useState<CheckInOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [scanning, setScanning] = useState(false);
  const [canScan, setCanScan] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const busy = useRef(false);

  useEffect(() => { setCanScan(typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia); }, []);

  const submit = (raw: string) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    start(async () => {
      const r = await A.checkInAction(editionId, raw);
      busy.current = false;
      if (r.ok) setOutcome(r.outcome);
      else { setOutcome(null); setError(r.detail ?? 'Check-in failed.'); }
      setCode('');
      input.current?.focus();
    });
  };

  useEffect(() => {
    if (!scanning) return;
    let stream: MediaStream | null = null;
    let stop = false;
    let last = '';
    let lastAt = 0;
    const Detector = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => BarcodeDetectorLike }).BarcodeDetector;
    const detector = new Detector({ formats: ['qr_code'] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        while (!stop) {
          const found = await detector.detect(video.current).catch(() => []);
          const value = found[0]?.rawValue;
          // The same code twice within 3 s is the same scan, not a second guest.
          if (value && (value !== last || Date.now() - lastAt > 3000)) { last = value; lastAt = Date.now(); submit(value); }
          await new Promise((res) => setTimeout(res, 250));
        }
      } catch {
        setError('The camera is not available. Type the code instead.');
        setScanning(false);
      }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restarts only when scanning toggles or the evening changes
  }, [scanning, editionId]);

  if (editions.length === 0) {
    return <p className="bc-meta">No published evening starts within 36 hours. Check-in opens for an evening on its day.</p>;
  }
  const shown = outcome ? RESULT_TEXT[outcome.result] : null;
  return (
    <div className="grid gap-4" style={{ maxWidth: 560 }}>
      <label className="bc-field">
        <span className="bc-label">Evening</span>
        <select className="bc-input" value={editionId} onChange={(e) => { setEditionId(e.target.value); setOutcome(null); }}>
          {editions.map((e) => <option key={e.id} value={e.id}>{e.title} · {new Date(e.startsAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' })}</option>)}
        </select>
      </label>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) submit(code); }}>
        <label className="bc-field" style={{ flex: '1 1 220px' }}>
          <span className="bc-label">Ticket code</span>
          <input ref={input} className="bc-input" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 16 }} autoFocus />
        </label>
        <button type="submit" className="bc-btn primary" disabled={pending || !code.trim()}>Check in</button>
        {canScan && <button type="button" className="bc-btn" onClick={() => setScanning((s) => !s)}>{scanning ? 'Stop camera' : 'Scan with camera'}</button>}
      </form>
      {scanning && <video ref={video} muted playsInline style={{ width: '100%', maxWidth: 420, borderRadius: 'var(--radius-md)', background: '#000' }} />}
      {shown && (
        <div className="bc-notice" data-tone={shown.tone} role="status" aria-live="assertive" data-result={outcome!.result} style={{ fontSize: 18 }}>
          <div>
            <strong>{shown.title}</strong>
            {outcome!.orderNumber && <div className="bc-meta" style={{ fontSize: 14 }}>{outcome!.name} · {outcome!.orderNumber} · ticket {outcome!.seq} of {outcome!.quantity}</div>}
            {outcome!.result === 'duplicate' && outcome!.checkedInAt && <div className="bc-meta" style={{ fontSize: 14 }}>First admitted {new Date(outcome!.checkedInAt).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin' })}</div>}
          </div>
        </div>
      )}
      {error && <div className="bc-notice" data-tone="critical" role="alert">{error}</div>}
    </div>
  );
}

/* ── Waitlist, enquiries, email ────────────────────────────────────────── */

export function NotifyWaitlistButton({ editionId, waiting }: { editionId: string; waiting: number }) {
  return (
    <ActionButton
      label={`Email ${waiting} waiting guest(s) that seats are free`}
      confirm="Send the “seats available” email to everyone on this evening’s waitlist who has not been told yet? First to book gets the seats."
      run={() => A.notifyWaitlistAction(editionId) as Promise<R>}
      success={(r) => `${r.notified} guest(s) queued (${r.remaining} seat(s) free).`}
    />
  );
}

export function EnquiryStatus({ id, status }: { id: string; status: string }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<R | null>(null);
  const router = useRouter();
  return (
    <div className="grid gap-1">
      <select className="bc-input" style={{ minWidth: 130 }} defaultValue={status} disabled={pending} aria-label="Enquiry status" onChange={(e) => { const v = e.target.value; start(async () => { const r = await A.setEnquiryStatusAction(id, v); setResult(r as R); if (r.ok) router.refresh(); }); }}>
        {['new', 'contacted', 'offered', 'won', 'lost', 'closed'].map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      {result && !result.ok && <ResultNotice result={result} success={() => ''} />}
    </div>
  );
}

export function DrainOutboxButton() {
  return <ActionButton className="bc-btn sm" label="Send queued emails now" run={A.drainOutboxAction as () => Promise<R>} success={(r) => `${r.sent} sent, ${r.deferred} waiting (transport off), ${r.failed} failed.`} />;
}

/* ── Tabs ──────────────────────────────────────────────────────────────── */

const TABS = [
  { href: '/admin/atelier', label: 'Evenings', match: (p: string) => p === '/admin/atelier' || p.startsWith('/admin/atelier/editions') },
  { href: '/admin/atelier/orders', label: 'Orders', match: (p: string) => p.startsWith('/admin/atelier/orders') },
  { href: '/admin/atelier/check-in', label: 'Door', match: (p: string) => p.startsWith('/admin/atelier/check-in') },
  { href: '/admin/atelier/enquiries', label: 'Enquiries & waitlist', match: (p: string) => p.startsWith('/admin/atelier/enquiries') },
];

export function AtelierTabs() {
  const pathname = usePathname();
  return (
    <nav className="bc-page-tabs" aria-label="Atelier">
      {TABS.map((t) => <Link key={t.href} href={t.href} aria-current={t.match(pathname) ? 'page' : undefined}>{t.label}</Link>)}
    </nav>
  );
}
