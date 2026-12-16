'use client';

/**
 * The short-term booking request — the primary conversion action of the
 * accommodation journey, reached from every "Jetzt buchen" that is not already
 * standing in front of one specific apartment.
 *
 * ── Why this is an enquiry and not a booking ─────────────────────────────
 * The previous modal let a guest pay in full, by card or PayPal, for any date
 * they liked. No availability source exists anywhere in this project (see
 * lib/booking/availability.ts), so that flow could confirm and charge for a
 * week already sold on another platform. Payment is therefore not reachable
 * from the frontend (see PAYMENT_ENABLED in lib/content/brand.ts). The Stripe,
 * PayPal and n8n configuration itself was not modified — only the frontend
 * path into it was removed.
 *
 * With the channel manager connected, /api/booking/availability answers for real
 * and this form gains a result step. Its fields already carry exactly what the
 * booking service will need.
 *
 * Dates go through the shared DateField (components/ui-kit/date-field.tsx), so
 * they look and read the same here as in the hero panel and the rental dialog.
 * It stays a native input: keyboard and screen-reader behaviour is the
 * platform's, and no custom calendar implies availability we cannot confirm.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { Loader as Loader2 } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { useTurnstile } from '@/components/shared/turnstile';
import { TURNSTILE_ACTIONS } from '@/lib/security/turnstile';
import { apartments, bookableApartments } from '@/lib/content/apartments';
import { brand } from '@/lib/content/brand';
import { guestReference, submitEnquiry } from '@/lib/enquiry/submit';
import { MAX_GUESTS, MIN_GUESTS, nextDayIso, todayIso, type StayQuery } from '@/lib/booking/availability';
import { CtaButton } from '@/components/ui-kit/cta';
import { DateField } from '@/components/ui-kit/date-field';
import { firstNameOf, saveReceipt } from '@/lib/success/receipt';
import {
  ContactFields,
  EMAIL_PATTERN,
  inputClass,
  labelClass,
  OptionalHint,
  SubmitError,
  PrivacyNotice,
} from '@/components/enquiry/enquiry-fields';

type Status = 'idle' | 'sending' | 'error';

export function ShortTermEnquiryForm({
  unitSlug,
  stay,
  onClose,
}: {
  unitSlug?: string;
  stay?: StayQuery;
  onClose: () => void;
}) {
  const { locale } = useI18n();
  const ts = useTurnstile(TURNSTILE_ACTIONS.enquiry, locale);
  const de = locale === 'de';
  const router = useRouter();

  const [form, setForm] = useState({
    apartment: unitSlug ?? '',
    arrival: stay?.arrival ?? '',
    departure: stay?.departure ?? '',
    guests: String(stay?.guests ?? 2),
    name: '',
    email: '',
    phone: '',
    message: '',
  });
  const [status, setStatus] = useState<Status>('idle');
  const [touched, setTouched] = useState(false);

  const set = (key: keyof typeof form) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  const emailValid = EMAIL_PATTERN.test(form.email.trim());
  const nameValid = form.name.trim().length >= 2;
  const canSubmit = nameValid && emailValid && status !== 'sending';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!canSubmit) return;
    if (!ts.ready) return ts.nudge();

    setStatus('sending');

    const selected = apartments.find((a) => a.slug === form.apartment);

    try {
      const sent = await submitEnquiry('stay-enquiry', {
        type: 'availability-enquiry',
        apartment: selected ? { slug: selected.slug, name: selected.name.de } : null,
        stay: {
          arrival: form.arrival || null,
          departure: form.departure || null,
          guests: Number(form.guests) || null,
        },
        guest: {
          name: form.name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || null,
          message: form.message.trim() || null,
          locale,
        },
        meta: {
          source: 'website-enquiry',
          brand: brand.name,
        },
        turnstile: ts.token,
      });
      // The confirmation is a page of its own (/thank-you/stay-enquiry). The
      // dialog lives in the persistent layout, so it closes before we leave.
      saveReceipt('stay-enquiry', {
        firstName: firstNameOf(form.name),
        reference: guestReference(sent.reference),
        unitSlug: selected?.slug,
        arrival: form.arrival || undefined,
        departure: form.departure || undefined,
        guests: Number(form.guests) || undefined,
      });
      onClose();
      router.push('/thank-you/stay-enquiry');
    } catch {
      ts.reset();
      setStatus('error');
    }
  };


  // Only units that declare the 'short-term' mode and are ready today. A
  // commercial unit can never appear in this list.
  const options = bookableApartments();

  return (
    <motion.form initial={false} onSubmit={handleSubmit} className="px-6 py-6 space-y-5" noValidate>
      {options.length > 0 && (
        <div>
          <label htmlFor="enq-apartment" className={labelClass}>
            {de ? 'Apartment' : 'Apartment'}
          </label>
          <select
            id="enq-apartment"
            value={form.apartment}
            onChange={(e) => set('apartment')(e.target.value)}
            className={inputClass}
          >
            <option value="">{de ? 'Noch offen — bitte beraten' : 'Undecided — please advise'}</option>
            {options.map((a) => (
              <option key={a.slug} value={a.slug}>
                {a.name[locale]}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <DateField
          id="enq-arrival"
          label={de ? 'Anreise' : 'Arrival'}
          value={form.arrival}
          onChange={set('arrival')}
          min={todayIso()}
        />
        <DateField
          id="enq-departure"
          label={de ? 'Abreise' : 'Departure'}
          value={form.departure}
          onChange={set('departure')}
          min={nextDayIso(form.arrival) ?? todayIso()}
        />
      </div>

      <div>
        <label htmlFor="enq-guests" className={labelClass}>
          {de ? 'Personen' : 'Guests'}
        </label>
        <input
          id="enq-guests"
          type="number"
          min={MIN_GUESTS}
          max={MAX_GUESTS}
          inputMode="numeric"
          value={form.guests}
          onChange={(e) => set('guests')(e.target.value)}
          className={inputClass}
        />
      </div>

      <div className="rule-hair" aria-hidden="true" />

      <ContactFields
        locale={locale}
        idPrefix="enq"
        values={{ name: form.name, email: form.email, phone: form.phone }}
        onChange={(key, value) => set(key)(value)}
        touched={touched}
      />

      <div>
        <label htmlFor="enq-message" className={labelClass}>
          {de ? 'Ihre Nachricht' : 'Your message'} <OptionalHint locale={locale} />
        </label>
        <textarea
          id="enq-message"
          rows={3}
          value={form.message}
          onChange={(e) => set('message')(e.target.value)}
          placeholder={
            de
              ? 'Anlass der Reise, Fragen zur Ausstattung, gewünschte Anreisezeit …'
              : 'Reason for travel, questions about the apartment, preferred arrival time …'
          }
          className={`${inputClass} resize-none`}
        />
      </div>

      {status === 'error' && <SubmitError locale={locale} />}

      <PrivacyNotice locale={locale} />

      {ts.widget}

      <div className="pt-1">
        <CtaButton type="submit" full disabled={status === 'sending'}>
          {status === 'sending' ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              {de ? 'Wird gesendet …' : 'Sending …'}
            </span>
          ) : (
            // Matches the booking dialog's final action, so the same journey
            // does not end in two differently named buttons.
            de ? 'Buchung anfragen' : 'Request booking'
          )}
        </CtaButton>
        <p className="mt-3 text-[12px] leading-relaxed text-muted-foreground text-center">
          {de
            ? 'Mit dem Absenden ist noch nichts verbindlich und es wird nichts abgebucht. Verfügbarkeit und Preis bestätigen wir persönlich.'
            : 'Submitting binds nothing and charges nothing. We confirm availability and price personally.'}
        </p>
      </div>
    </motion.form>
  );
}
