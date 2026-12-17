'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { contact } from '@/lib/content/brand';
import { getRentalUnit } from '@/lib/content/apartments';
import { greetingFor, PREVIEW_SUBMISSION_NOTE, resolveScene, SUCCESS_SCENES, type ThankYouKind } from '@/lib/content/success';
import { wasPreviewSubmission } from '@/lib/enquiry/submit';
import { readReceipt, type Receipt } from '@/lib/success/receipt';
import { SuccessExperience, SuccessStage, type TicketRow } from '@/components/success/success-experience';
import { referenceRow, rentalRows, stayRows, waitlistRows } from '@/components/success/ticket-rows';
import { CtaLink, label } from '@/components/ui-kit/cta';

/**
 * The receipt is read after mount — sessionStorage does not exist on the
 * server — and the stage stays blank for that one frame, so the visitor never
 * sees a general page snap into a personal one.
 */
export default function ThankYouClient({ kind }: { kind: ThankYouKind }) {
  const { locale } = useI18n();
  const de = locale === 'de';
  const [receipt, setReceipt] = useState<Receipt | null | undefined>(undefined);
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    setReceipt(readReceipt(kind));
    setPreview(wasPreviewSubmission());
    window.scrollTo(0, 0);
  }, [kind]);

  if (receipt === undefined) return <SuccessStage tone={SUCCESS_SCENES[kind].tone} />;

  const r = receipt ?? {};
  const unit = r.unitSlug ? getRentalUnit(r.unitSlug) : undefined;
  const scene = resolveScene(kind, variantOf(kind, r));

  let ticket: TicketRow[] = [];
  let ticketHeading: string | undefined;
  if (kind === 'booking-request' || kind === 'stay-enquiry') {
    ticket = stayRows({ arrival: r.arrival, departure: r.departure, guests: r.guests, reference: r.reference }, locale);
  } else if (kind === 'rental-enquiry' || kind === 'business-enquiry' || kind === 'appointment-request') {
    ticket = [...referenceRow(r.reference, locale), ...rentalRows({ request: r.request, party: r.party, interest: r.interest }, locale)];
    ticketHeading = de ? 'Ihre Anfrage' : 'Your enquiry';
  } else if (kind === 'waitlist') {
    const rows = waitlistRows(unit, locale);
    ticket = rows.length ? [...referenceRow(r.reference, locale), ...rows] : [];
    ticketHeading = de ? 'Vorgemerkt für' : 'Noted for';
  }

  return (
    <>
      <SuccessExperience
        scene={scene}
        locale={locale}
        greeting={greetingFor(r.firstName, 'thanks', locale)}
        unit={unit}
        ticket={ticket}
        ticketHeading={ticketHeading}
        actions={<Actions kind={kind} />}
      />
      {preview ? <PreviewSubmissionNote de={de} /> : null}
    </>
  );
}

/** Preview Worker only: says plainly that nothing was sent (same treatment as the Atelier preview bar). */
function PreviewSubmissionNote({ de }: { de: boolean }) {
  const l = de ? 'de' : 'en';
  return (
    <div
      role="note"
      data-preview-submission="true"
      className="sticky bottom-0 z-40 border-t px-4 py-2.5"
      style={{ background: 'hsl(var(--ink))', borderColor: 'hsl(var(--on-dark-muted) / 0.25)' }}
    >
      <p className="container-luxury flex items-baseline justify-center gap-x-3 text-center text-[12px] leading-snug sm:text-[13px]" style={{ color: 'hsl(var(--on-dark-muted))' }}>
        <span className="shrink-0 rounded-[var(--radius-xs)] border px-1.5 py-0.5 text-[11px] uppercase tracking-[0.12em]" style={{ borderColor: 'hsl(var(--on-dark-muted) / 0.5)' }}>
          {PREVIEW_SUBMISSION_NOTE.badge[l]}
        </span>
        <span>{PREVIEW_SUBMISSION_NOTE.text[l]}</span>
      </p>
    </div>
  );
}

function variantOf(kind: ThankYouKind, r: Receipt): string | undefined {
  if (kind === 'rental-enquiry') return r.request;
  if (kind === 'appointment-request') return r.party;
  return undefined;
}

function Actions({ kind }: { kind: ThankYouKind }) {
  const { locale } = useI18n();
  const whatsapp = (
    <CtaLink href={contact.whatsapp} external variant="secondary">
      {label('writeWhatsApp', locale)}
    </CtaLink>
  );

  switch (kind) {
    case 'booking-request':
    case 'stay-enquiry':
      return (
        <>
          <CtaLink href="/bayreuth-2026" withArrow>{label('discoverBayreuth', locale)}</CtaLink>
          {whatsapp}
        </>
      );
    case 'rental-enquiry':
    case 'business-enquiry':
    case 'appointment-request':
      return (
        <>
          <CtaLink href="/mieten" withArrow>{label('exploreRentals', locale)}</CtaLink>
          {whatsapp}
        </>
      );
    case 'waitlist':
      return (
        <>
          <CtaLink href="/apartments" withArrow>{label('exploreApartments', locale)}</CtaLink>
          {whatsapp}
        </>
      );
    case 'message':
      return (
        <>
          <CtaLink href="/journal" withArrow>{label('readJournal', locale)}</CtaLink>
          <CtaLink href="/" variant="secondary">{label('toHomepage', locale)}</CtaLink>
        </>
      );
  }
}
