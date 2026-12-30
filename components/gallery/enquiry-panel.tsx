'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE PURCHASE ENQUIRY — the start of a conversation, not a checkout.
 *
 * A native modal <dialog>: the browser traps focus, Escape closes it, and the
 * page behind is inert. A side panel on wide screens, a full sheet on phones.
 * It keeps the work's identity (image, number, title) in view throughout.
 *
 * Nothing is sold, reserved or held: the copy says so above the button. The
 * request goes to /api/gallery/enquiry, which resolves the work from the
 * trusted catalogue (the browser sends only its permanent id) and reports
 * "delivered" only when delivery really succeeded. Every other outcome —
 * preview test, duplicate, not configured, rate limit, failure — is shown
 * as what it is. Never a success animation without a server confirmation.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTurnstile } from '@/components/shared/turnstile';
import { TURNSTILE_ACTIONS } from '@/lib/security/turnstile';
import { contact } from '@/lib/content/brand';
import { G } from '@/lib/gallery/copy';
import { catalogueNumber } from '@/lib/gallery/format';
import { EMAIL_PATTERN } from '@/components/enquiry/enquiry-fields';
import { firstNameOf } from '@/lib/success/receipt';
import { Arrow, useG } from '@/components/gallery/primitives';

export interface EnquiryWork {
  /** Permanent id — the only thing about the work the server is told. */
  id: string;
  order: number;
  title: string;
  artist?: string;
  thumb?: string;
  /** Sold or not for sale: the panel asks for questions, not for interest in buying. */
  forSale?: boolean;
}

type Status = 'idle' | 'sending' | 'success' | 'test' | 'duplicate' | 'error' | 'unavailable' | 'rate';
const DONE: Status[] = ['success', 'test', 'duplicate'];

export function EnquiryPanel({ open, onClose, work, preview = false }: { open: boolean; onClose: () => void; work?: EnquiryWork; preview?: boolean }) {
  const { tr, locale } = useG();
  const ts = useTurnstile(TURNSTILE_ACTIONS.gallery, locale);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [shown, setShown] = useState(false);
  const [status, setStatus] = useState<Status>('idle');
  const [touched, setTouched] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', phone: '', message: '', website: '' });
  const ids = useId();

  // Open: showModal, then let the next frame start the transition.
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      document.documentElement.style.overflow = 'hidden';
      requestAnimationFrame(() => {
        setShown(true);
        heading.current?.focus({ preventScroll: true });
      });
    }
  }, [open]);

  // Leaving the page with the browser's Back button unmounts this without close():
  // the scroll lock sits on <html> and would follow the visitor to every next page.
  useEffect(() => () => {
    document.documentElement.style.overflow = '';
  }, []);

  const close = useCallback(() => {
    const d = dialog.current;
    setShown(false);
    const done = () => {
      d?.close();
      document.documentElement.style.overflow = '';
      onClose();
      // A fresh panel next time, unless the visitor was mid-way through typing.
      setStatus((s) => (s === 'sending' ? s : 'idle'));
      if (DONE.includes(status)) setForm({ name: '', email: '', phone: '', message: '', website: '' });
      setTouched(false);
    };
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) done();
    else window.setTimeout(done, 300);
  }, [onClose, status]);

  // Escape: animate out instead of the browser's instant close.
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    const onCancel = (e: Event) => {
      e.preventDefault();
      close();
    };
    d.addEventListener('cancel', onCancel);
    return () => d.removeEventListener('cancel', onCancel);
  }, [close]);

  const nameOk = form.name.trim().length >= 2;
  const emailOk = EMAIL_PATTERN.test(form.email.trim());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!nameOk || !emailOk || status === 'sending') return;
    if (!ts.ready) return ts.nudge();
    setStatus('sending');
    let next: Status = 'error';
    try {
      const response = await fetch('/api/gallery/enquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          artworkId: work?.id ?? null,
          name: form.name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || null,
          message: form.message.trim() || null,
          locale,
          website: form.website,
          preview,
          turnstile: ts.token,
        }),
      });
      const json = (await response.json().catch(() => ({}))) as { status?: string };
      next =
        response.status === 429 ? 'rate'
        : response.status === 503 ? 'unavailable'
        : !response.ok ? 'error'
        : json.status === 'delivered' ? 'success'
        : json.status === 'test' ? 'test'
        : json.status === 'duplicate' ? 'duplicate'
        : 'error'; // 'ignored' (honeypot) or anything unexpected is never shown as success
    } catch {
      next = 'error';
    }
    if (!DONE.includes(next)) ts.reset();
    setStatus(next);
    if (DONE.includes(next)) requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  };

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const first = firstNameOf(form.name);

  return (
    <dialog ref={dialog} className="g-panel" data-open={shown} aria-labelledby={`${ids}-h`} onClick={(e) => e.target === dialog.current && close()}>
      <div className="g-panel-inner">
        <div className="g-panel-head">
          <span className="g-label g-label--quiet">Galerie 26</span>
          <button type="button" className="g-close g-label" onClick={close}>
            {tr(G.enquiry.close)}
            <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M1 1l12 12M13 1L1 13" /></svg>
          </button>
        </div>

        <div className="g-panel-body">
          {work && (
            <div className="g-panel-work">
              {/* eslint-disable-next-line @next/next/no-img-element -- images are unoptimized site-wide */}
              {work.thumb ? <img src={work.thumb} alt="" width={72} height={72} /> : <span style={{ width: 72, height: 72, background: 'var(--g-paper-deep)' }} />}
              <div>
                <div className="g-label g-label--quiet g-num">{catalogueNumber(work.order)}{work.artist ? ` · ${work.artist}` : ''}</div>
                <div className="g-caption-title" style={{ marginTop: 6 }}>{work.title}</div>
              </div>
            </div>
          )}

          {DONE.includes(status) ? (
            <div className="g-success" role="status">
              <svg className="g-check" viewBox="0 0 56 56" aria-hidden="true">
                <circle cx="28" cy="28" r="26" />
                <path d="M18 29l7 7 13-15" />
              </svg>
              <h2 ref={heading} tabIndex={-1} id={`${ids}-h`} className="g-title g-panel-title" style={{ outline: 'none' }}>
                {status === 'test' ? tr(G.enquiry.testTitle) : <>{tr(G.enquiry.successTitle)}{first ? `, ${first}` : ''}.</>}
              </h2>
              {status === 'test' ? (
                <p className="g-prose">{tr(G.enquiry.testBody)}</p>
              ) : status === 'duplicate' ? (
                <p className="g-prose">{tr(G.enquiry.duplicate)} {tr(G.enquiry.successNext)}</p>
              ) : (
                <p className="g-prose">
                  {work ? <>{tr(G.enquiry.successWork)} <em>{work.title}</em> </> : <>{tr(G.enquiry.successGallery)} </>}
                  {tr(G.enquiry.successArrived)} {tr(G.enquiry.successNext)}
                </p>
              )}
              <p className="g-small">{tr(G.enquiry.nonBinding)}</p>
              <div>
                <button type="button" className="g-link g-label" onClick={close}>
                  {work ? tr(G.enquiry.done) : tr(G.enquiry.doneGallery)}
                  <Arrow />
                </button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: 'grid', gap: 12 }}>
                <h2 ref={heading} tabIndex={-1} id={`${ids}-h`} className="g-title g-panel-title" style={{ outline: 'none' }}>
                  {work ? tr(work.forSale === false ? G.enquiry.titleQuestion : G.enquiry.titleWork) : tr(G.enquiry.titleGallery)}
                </h2>
                <p className="g-prose" style={{ fontSize: '1.06rem' }}>{tr(G.enquiry.lead)}</p>
              </div>

              <form className="g-form" onSubmit={submit} noValidate>
                <Field id={`${ids}-name`} label={tr(G.enquiry.name)} invalid={touched && !nameOk} error={tr(G.enquiry.nameError)}>
                  <input id={`${ids}-name`} name="name" autoComplete="name" value={form.name} onChange={set('name')} aria-invalid={touched && !nameOk} aria-describedby={touched && !nameOk ? `${ids}-name-e` : undefined} />
                </Field>
                <Field id={`${ids}-email`} label={tr(G.enquiry.email)} invalid={touched && !emailOk} error={tr(G.enquiry.emailError)}>
                  <input id={`${ids}-email`} name="email" type="email" inputMode="email" autoComplete="email" value={form.email} onChange={set('email')} aria-invalid={touched && !emailOk} aria-describedby={touched && !emailOk ? `${ids}-email-e` : undefined} />
                </Field>
                <Field id={`${ids}-phone`} label={tr(G.enquiry.phone)} optional={tr(G.enquiry.optional)}>
                  <input id={`${ids}-phone`} name="phone" type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} />
                </Field>
                <Field id={`${ids}-message`} label={tr(G.enquiry.message)} optional={tr(G.enquiry.optional)}>
                  <textarea id={`${ids}-message`} name="message" rows={3} placeholder={tr(G.enquiry.messageHint)} value={form.message} onChange={set('message')} />
                </Field>

                {/* Honeypot: invisible to people and to assistive technology; bots fill it. */}
                <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
                  <label htmlFor={`${ids}-website`}>Website</label>
                  <input id={`${ids}-website`} name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} />
                </div>

                <p className="g-small">{tr(G.enquiry.nonBinding)}</p>

                {(status === 'error' || status === 'unavailable' || status === 'rate') && (
                  <div className="g-form-error" role="alert">
                    <span>{tr(status === 'rate' ? G.enquiry.rateError : status === 'unavailable' ? G.enquiry.unavailableError : G.enquiry.sendError)}</span>
                    {contact.email && (
                      <a className="g-link" href={`mailto:${contact.email}?subject=${encodeURIComponent('Galerie 26')}`} style={{ justifySelf: 'start' }}>
                        {tr(G.visit.email)} · {contact.email} <Arrow />
                      </a>
                    )}
                    <a className="g-link" href={contact.whatsapp} target="_blank" rel="noopener noreferrer" style={{ justifySelf: 'start' }}>
                      {tr(G.visit.whatsapp)} <Arrow />
                    </a>
                  </div>
                )}

                {ts.widget}

                <button type="submit" className="g-button g-button--full" disabled={status === 'sending'} aria-busy={status === 'sending'}>
                  {status === 'sending' ? (
                    <span className="g-sending">{tr(G.enquiry.sending)} <i aria-hidden="true" /></span>
                  ) : (
                    <>
                      <span>{tr(G.enquiry.submit)}</span>
                      <Arrow />
                    </>
                  )}
                </button>

                <p className="g-small" style={{ fontSize: 12 }}>
                  {tr(G.enquiry.privacyLead)}{' '}
                  <a href="/datenschutz" target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>{tr(G.enquiry.privacy)}</a>.
                </p>
              </form>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

function Field({ id, label, optional, invalid = false, error, children }: { id: string; label: string; optional?: string; invalid?: boolean; error?: string; children: React.ReactNode }) {
  return (
    <div className="g-field" data-invalid={invalid}>
      <label htmlFor={id}>
        <span>{label}</span>
        {optional && <span>{optional}</span>}
      </label>
      {children}
      <span className="g-field-line" aria-hidden="true" />
      {invalid && error && <span className="g-field-error" id={`${id}-e`}>{error}</span>}
    </div>
  );
}
