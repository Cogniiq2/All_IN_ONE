'use client';

/**
 * The long-term appointment request.
 *
 * Four steps, then a confirmation: who is asking, roughly when, how to reach
 * them, send. Selection-first like the booking dialog — the only typed fields
 * are first name, surname, email and mobile.
 *
 * ── What this is not ─────────────────────────────────────────────────────
 * Not a booking. There is no calendar of nights, no price, no payment, and no
 * step that could be mistaken for reserving the unit. It asks for a
 * conversation and says, at the point of submission and again on the
 * confirmation, that it creates no tenancy and no entitlement to one.
 *
 * Nothing legally sensitive is asked: no income, employer, SCHUFA, existing
 * tenancy, household size, nationality or date of birth. Adding any of those
 * needs explicit legal review — an initial enquiry may only collect what it
 * takes to answer it.
 *
 * ── And not a confirmed appointment either ───────────────────────────────
 * Submitting this form does not fix a time; BoLaGio answers with one
 * afterwards. So the confirmation offers no "Termin in Kalender eintragen" —
 * that would put an appointment nobody has agreed to into someone's calendar.
 * The calendar action is built and ready (components/booking/add-to-calendar
 * .tsx) and appears by itself if a fixed time ever comes back with the
 * response.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, Briefcase, Check, Loader as Loader2, User } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { useTurnstile } from '@/components/shared/turnstile';
import { TURNSTILE_ACTIONS } from '@/lib/security/turnstile';
import { brand } from '@/lib/content/brand';
import { guestReference, submitEnquiry } from '@/lib/enquiry/submit';
import { todayIso } from '@/lib/booking/availability';
import { formatDateTime } from '@/lib/booking/date-format';
import {
  appointmentEvent,
  readConfirmedAppointment,
  readResponsePayload,
  type ConfirmedAppointment,
} from '@/lib/booking/calendar';
import { isCommercial, longTermModesOf } from '@/lib/content/apartments';
import { DialogModal, Step, StepActions } from '@/components/ui-kit/modal';
import { useUnitFlow } from '@/components/units/unit-flow-context';
import { CtaButton } from '@/components/ui-kit/cta';
import { DateField } from '@/components/ui-kit/date-field';
import { AddToCalendar } from '@/components/booking/add-to-calendar';
import { firstNameOf, saveReceipt } from '@/lib/success/receipt';
import { EMAIL_PATTERN, PrivacyNotice, SubmitError, inputClass, labelClass } from '@/components/enquiry/enquiry-fields';

type Status = 'idle' | 'sending' | 'success' | 'error';

/** Who is asking. This decides the legal framework a tenancy would sit in. */
const PARTIES = [
  {
    id: 'private',
    icon: User,
    de: { title: 'Privatperson', body: 'Ich suche Wohnraum für mich oder meine Familie.' },
    en: { title: 'Private individual', body: 'I am looking for a home for myself or my family.' },
  },
  {
    id: 'company',
    icon: Briefcase,
    de: { title: 'Gewerbe / Unternehmen', body: 'Ich suche Fläche für ein Unternehmen oder eine Tätigkeit.' },
    en: { title: 'Business / company', body: 'I am looking for space for a company or a trade.' },
  },
] as const;
type PartyId = (typeof PARTIES)[number]['id'];

const TIMING = [
  { id: 'asap', de: 'So bald wie möglich', en: 'As soon as possible' },
  { id: '3-months', de: 'In den nächsten drei Monaten', en: 'Within three months' },
  { id: '6-months', de: 'In den nächsten sechs Monaten', en: 'Within six months' },
  { id: 'flexible', de: 'Zeitlich flexibel', en: 'Flexible on timing' },
] as const;
type TimingId = (typeof TIMING)[number]['id'];

const DURATION = [
  { id: 'undecided', de: 'Noch offen', en: 'Not yet decided' },
  { id: 'under-1-year', de: 'Bis 1 Jahr', en: 'Up to 1 year' },
  { id: '1-2-years', de: '1–2 Jahre', en: '1–2 years' },
  { id: 'over-2-years', de: 'Über 2 Jahre', en: 'Over 2 years' },
] as const;
type DurationId = (typeof DURATION)[number]['id'];

const LAST_STEP = 3;

export function AppointmentModal() {
  const { locale } = useI18n();
  const ts = useTurnstile(TURNSTILE_ACTIONS.enquiry, locale);
  const de = locale === 'de';
  const { unit, stage, backToDetail, close } = useUnitFlow();
  const router = useRouter();

  const open = stage === 'appointment' && Boolean(unit);

  const [step, setStep] = useState(1);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [status, setStatus] = useState<Status>('idle');
  const [touched, setTouched] = useState(false);

  const [party, setParty] = useState<PartyId>('private');
  const [timing, setTiming] = useState<TimingId>('asap');
  const [duration, setDuration] = useState<DurationId>('undecided');
  const [start, setStart] = useState('');
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', phone: '' });
  /**
   * An appointment BoLaGio has actually fixed a time for.
   *
   * This form asks FOR an appointment; it does not create one. BoLaGio still
   * has to come back with a time, so today the endpoint has nothing to confirm
   * and this stays null — the confirmation says we will be in touch, and offers
   * no calendar entry, because there is no appointment to put in a calendar.
   * If a fixed time ever comes back with the response, the entry appears on its
   * own. See the rule at the top of lib/booking/calendar.ts.
   */
  const [confirmed, setConfirmed] = useState<ConfirmedAppointment | null>(null);

  // The unit answers the first question when it can only be one thing.
  useEffect(() => {
    if (!open || !unit) return;
    const modes = longTermModesOf(unit);
    setParty(modes.length === 1 && modes[0] === 'long-term-commercial' ? 'company' : 'private');
    setStep(1);
    setDirection(1);
    setStatus('idle');
    setTouched(false);
    setConfirmed(null);
  }, [open, unit]);

  const firstValid = form.firstName.trim().length >= 2;
  const lastValid = form.lastName.trim().length >= 2;
  const emailValid = EMAIL_PATTERN.test(form.email.trim());
  const phoneValid = form.phone.trim().length >= 5;
  const contactValid = firstValid && lastValid && emailValid && phoneValid;

  const canAdvance = step === 3 ? contactValid : true;

  const go = (delta: 1 | -1) => {
    if (delta === 1 && !canAdvance) { setTouched(true); return; }
    setDirection(delta);
    setStep((s) => Math.min(LAST_STEP, Math.max(1, s + delta)));
    setTouched(false);
  };

  const submit = async () => {
    if (!contactValid) { setTouched(true); return; }
    if (!ts.ready) return ts.nudge();
    setStatus('sending');
    try {
      const sent = await submitEnquiry('appointment-request', {
        type: 'long-term-rental-enquiry',
        unit: unit ? { slug: unit.slug, name: unit.name.de, kind: unit.kind ?? 'apartment' } : null,
        tenancy: {
          interest: party === 'company' ? 'long-term-commercial' : 'long-term-residential',
          partyType: party,
          desiredStart: start || null,
          timing,
          expectedDuration: duration,
          request: 'appointment',
        },
        contact: {
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          name: `${form.firstName.trim()} ${form.lastName.trim()}`,
          email: form.email.trim(),
          phone: form.phone.trim(),
          locale,
        },
        meta: { source: 'website-rental-appointment', brand: brand.name },
        turnstile: ts.token,
      });
      // Only a real, fixed time counts. A request that went through is not one.
      const fixed = readConfirmedAppointment(sent) ?? null;
      if (!fixed) {
        // The usual case: a request, confirmed on a page of its own. The
        // dialog lives in the persistent layout, so it closes first.
        saveReceipt('appointment-request', {
          firstName: firstNameOf(form.firstName),
          reference: guestReference(sent.reference),
          unitSlug: unit?.slug,
          party,
          interest: party === 'company' ? 'long-term-commercial' : 'long-term-residential',
        });
        close();
        router.push('/thank-you/appointment-request');
        return;
      }
      // A time BoLaGio has actually fixed stays in the dialog, with its
      // calendar entry — see lib/booking/calendar.ts.
      setConfirmed(fixed);
      setStatus('success');
    } catch {
      ts.reset();
      setStatus('error');
    }
  };

  if (!unit) return null;
  const commercial = isCommercial(unit);

  return (
    <DialogModal
      open={open}
      onOpenChange={(next) => !next && close()}
      eyebrow={`${brand.name} · ${unit.name[locale]}`}
      title={de ? 'Termin anfragen' : 'Request an appointment'}
      description={
        status === 'success'
          ? undefined
          : de
          ? 'Drei kurze Schritte. Wir melden uns persönlich mit einem Terminvorschlag.'
          : 'Three short steps. We come back personally with a suggested time.'
      }
    >
      {status !== 'success' && <Progress step={step} />}

      <div className="px-6 py-6">
        <AnimatePresence mode="wait" initial={false}>
          {status === 'success' ? (
            <SuccessState
              key="done"
              firstName={form.firstName}
              confirmed={confirmed}
              unitName={unit.name[locale]}
              onClose={close}
            />
          ) : (
            <Step key={step} direction={direction}>
              {step === 1 && <StepParty party={party} setParty={setParty} commercial={commercial} />}
              {step === 2 && (
                <StepTiming
                  timing={timing} setTiming={setTiming}
                  duration={duration} setDuration={setDuration}
                  start={start} setStart={setStart}
                />
              )}
              {step === 3 && (
                <>
                  <StepContact form={form} setForm={setForm} touched={touched} valid={contactValid} />
                  <PrivacyNotice locale={locale} className="mt-4" />
                  {ts.widget && <div className="mt-4">{ts.widget}</div>}
                </>
              )}

              {status === 'error' && <div className="mt-5"><SubmitError locale={locale} /></div>}

              <StepActions>
                <div className="flex items-center gap-3">
                  {step > 1 && (
                    <button type="button" onClick={() => go(-1)}
                            className="cta-secondary !min-h-[48px] !px-4"
                            aria-label={de ? 'Zurück' : 'Back'}>
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  {step < LAST_STEP ? (
                    <CtaButton full withArrow onClick={() => go(1)}>{de ? 'Weiter' : 'Continue'}</CtaButton>
                  ) : (
                    <CtaButton full disabled={status === 'sending'} onClick={submit}>
                      {status === 'sending' ? (
                        <span className="inline-flex items-center gap-2">
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          {de ? 'Wird gesendet …' : 'Sending …'}
                        </span>
                      ) : de ? 'Termin anfragen' : 'Request appointment'}
                    </CtaButton>
                  )}
                </div>
              </StepActions>

              {step === LAST_STEP && (
                <p className="mt-4 text-center text-[12px] leading-relaxed"
                   style={{ color: 'hsl(var(--muted-foreground))' }}>
                  {de
                    ? 'Die Anfrage ist unverbindlich. Sie begründet kein Mietverhältnis und keinen Anspruch auf Abschluss eines Mietvertrags.'
                    : 'The enquiry is non-binding. It creates no tenancy and no entitlement to a rental agreement.'}
                </p>
              )}
            </Step>
          )}
        </AnimatePresence>

        {step > 1 && status !== 'success' && (
          <button type="button" onClick={backToDetail}
                  className="mx-auto mt-6 block text-[12px] underline-offset-4 hover:underline"
                  style={{ color: 'hsl(var(--muted-foreground))' }}>
            {de ? 'Zurück zum Objekt' : 'Back to the property'}
          </button>
        )}
      </div>
    </DialogModal>
  );
}

function Progress({ step }: { step: number }) {
  const { locale } = useI18n();
  const labels = locale === 'de' ? ['Anliegen', 'Zeitraum', 'Kontakt'] : ['Interest', 'Timing', 'Contact'];
  return (
    <div className="border-b border-border/70 px-6 py-4">
      <div className="flex items-center gap-2">
        {labels.map((l, i) => {
          const active = i + 1 === step;
          const done = i + 1 < step;
          return (
            <div key={l} className="flex flex-1 flex-col gap-1.5">
              <span className="h-[2px] w-full transition-colors duration-500"
                    style={{ background: done || active ? 'hsl(var(--champagne-dark))' : 'hsl(var(--border))' }} />
              <span className="text-[10px] font-semibold uppercase tracking-[0.1em] transition-colors duration-500"
                    style={{ color: active ? 'hsl(var(--champagne-dark))' : 'hsl(var(--muted-foreground) / 0.75)' }}>
                {l}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── Steps ──────────────────────────────────────────────────────────────── */

function StepParty({
  party, setParty, commercial,
}: { party: PartyId; setParty: (p: PartyId) => void; commercial: boolean }) {
  const { locale } = useI18n();
  const de = locale === 'de';
  return (
    <div>
      <h3 className="display-3 text-[20px]">{de ? 'Worum geht es?' : 'What is this about?'}</h3>
      <p className="body-copy mt-2 text-[14px]">
        {commercial
          ? de ? 'Diese Fläche wird über einen Gewerbemietvertrag vermietet.'
               : 'This unit is let under a commercial rental agreement.'
          : de ? 'Das entscheidet, worüber wir im Gespräch sprechen.'
               : 'This decides what we talk about when we speak.'}
      </p>

      <div className="mt-6 flex flex-col gap-3">
        {PARTIES.map((p) => {
          const active = party === p.id;
          const copy = p[locale];
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setParty(p.id)}
              aria-pressed={active}
              className="flex min-h-[72px] items-start gap-4 p-4 text-left transition-colors"
              style={{
                borderRadius: 'var(--radius-md)',
                border: `1px solid ${active ? 'hsl(var(--champagne-dark))' : 'hsl(var(--border))'}`,
                background: active ? 'hsl(var(--champagne) / 0.14)' : 'transparent',
              }}
            >
              <p.icon className="mt-0.5 h-5 w-5 shrink-0"
                      style={{ color: 'hsl(var(--champagne-dark))' }} aria-hidden="true" />
              <span>
                <span className="block text-[15px] font-semibold">{copy.title}</span>
                <span className="mt-1 block text-[13px]" style={{ color: 'hsl(var(--muted-foreground))' }}>
                  {copy.body}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function StepTiming({
  timing, setTiming, duration, setDuration, start, setStart,
}: {
  timing: TimingId; setTiming: (t: TimingId) => void;
  duration: DurationId; setDuration: (d: DurationId) => void;
  start: string; setStart: (s: string) => void;
}) {
  const { locale } = useI18n();
  const de = locale === 'de';
  const [today, setToday] = useState<string | undefined>(undefined);
  // Computed after mount: "today" depends on the visitor's timezone and would
  // otherwise differ between server and client and break hydration.
  useEffect(() => setToday(todayIso()), []);

  return (
    <div>
      <h3 className="display-3 text-[20px]">{de ? 'Ab wann, und wie lange?' : 'From when, and for how long?'}</h3>
      <p className="body-copy mt-2 text-[14px]">
        {de ? 'Eine grobe Richtung genügt.' : 'A rough sense is enough.'}
      </p>

      {/*
        The three groups sit on a tighter rhythm than the other steps: this is
        the tallest step in the dialog, and on a 768px-high laptop or an iPad in
        landscape the extra air was what pushed the footer to the very bottom of
        the viewport. Nothing changed but the spacing — same chips, same order,
        same wording, same behaviour.
      */}
      <div className="mt-5">
        <p className={labelClass}>{de ? 'Gewünschter Beginn' : 'Preferred start'}</p>
        <div className="grid grid-cols-2 gap-2.5">
          {TIMING.map((t) => {
            const active = timing === t.id;
            return (
              <button key={t.id} type="button" onClick={() => setTiming(t.id)} aria-pressed={active}
                      className="min-h-[48px] px-3.5 py-2 text-left text-[13.5px] transition-colors"
                      style={{
                        borderRadius: 'var(--radius-sm)',
                        border: `1px solid ${active ? 'hsl(var(--champagne-dark))' : 'hsl(var(--border))'}`,
                        background: active ? 'hsl(var(--champagne) / 0.14)' : 'transparent',
                      }}>
                {t[locale]}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-5">
        <DateField
          id="appt-start"
          label={de ? 'Konkretes Datum' : 'A specific date'}
          optional
          value={start}
          onChange={setStart}
          min={today}
        />
      </div>

      <div className="mt-5">
        <p className={labelClass}>{de ? 'Voraussichtliche Mietdauer' : 'Expected duration'}</p>
        <div className="flex flex-wrap gap-2">
          {DURATION.map((d) => {
            const active = duration === d.id;
            return (
              <button key={d.id} type="button" onClick={() => setDuration(d.id)} aria-pressed={active}
                      className="min-h-[44px] px-3.5 text-[13px] transition-colors"
                      style={{
                        borderRadius: 'var(--radius-sm)',
                        border: `1px solid ${active ? 'hsl(var(--champagne-dark))' : 'hsl(var(--border))'}`,
                        background: active ? 'hsl(var(--champagne) / 0.14)' : 'transparent',
                      }}>
                {d[locale]}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function StepContact({
  form, setForm, touched, valid,
}: {
  form: { firstName: string; lastName: string; email: string; phone: string };
  setForm: (fn: (f: { firstName: string; lastName: string; email: string; phone: string }) =>
    { firstName: string; lastName: string; email: string; phone: string }) => void;
  touched: boolean; valid: boolean;
}) {
  const { locale } = useI18n();
  const de = locale === 'de';
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div>
      <h3 className="display-3 text-[20px]">{de ? 'Wie erreichen wir Sie?' : 'How do we reach you?'}</h3>
      <p className="body-copy mt-2 text-[14px]">
        {de ? 'Wir melden uns persönlich mit einem Terminvorschlag.' : 'We come back personally with a suggested time.'}
      </p>

      <div className="mt-6 space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="appt-first" className={labelClass}>
              {de ? 'Vorname' : 'First name'} <span aria-hidden="true">*</span>
            </label>
            <input id="appt-first" type="text" autoComplete="given-name" value={form.firstName}
                   onChange={(e) => set('firstName')(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label htmlFor="appt-last" className={labelClass}>
              {de ? 'Nachname' : 'Surname'} <span aria-hidden="true">*</span>
            </label>
            <input id="appt-last" type="text" autoComplete="family-name" value={form.lastName}
                   onChange={(e) => set('lastName')(e.target.value)} className={inputClass} />
          </div>
        </div>
        <div>
          <label htmlFor="appt-email" className={labelClass}>
            {de ? 'E-Mail' : 'Email'} <span aria-hidden="true">*</span>
          </label>
          <input id="appt-email" type="email" autoComplete="email" value={form.email}
                 onChange={(e) => set('email')(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label htmlFor="appt-phone" className={labelClass}>
            {de ? 'Handynummer' : 'Mobile number'} <span aria-hidden="true">*</span>
          </label>
          <input id="appt-phone" type="tel" autoComplete="tel" value={form.phone}
                 onChange={(e) => set('phone')(e.target.value)} className={inputClass} />
        </div>
      </div>

      {touched && !valid && (
        <p className="mt-3 text-[12px]" style={{ color: 'hsl(var(--destructive))' }}>
          {de
            ? 'Bitte füllen Sie Vorname, Nachname, E-Mail und Handynummer aus.'
            : 'Please complete first name, surname, email and mobile number.'}
        </p>
      )}
    </div>
  );
}

function SuccessState({
  firstName, confirmed, unitName, onClose,
}: {
  firstName: string;
  /** A time BoLaGio has actually fixed, or null. Never inferred from a submit. */
  confirmed: ConfirmedAppointment | null;
  unitName: string;
  onClose: () => void;
}) {
  const { locale } = useI18n();
  const de = locale === 'de';
  const reduce = useReducedMotion();

  return (
    <motion.div
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      className="py-8 text-center"
    >
      <div className="relative mx-auto h-[74px] w-[74px]">
        <svg viewBox="0 0 74 74" className="absolute inset-0 h-full w-full" aria-hidden="true">
          <motion.circle
            cx="37" cy="37" r="35" fill="none"
            stroke="hsl(var(--champagne-dark))" strokeWidth="1.25"
            initial={reduce ? false : { pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
            style={{ rotate: -90, transformOrigin: '50% 50%' }}
          />
        </svg>
        <motion.div
          className="absolute inset-0 flex items-center justify-center"
          initial={reduce ? false : { scale: 0.7, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: 0.45, duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          <Check className="h-7 w-7" style={{ color: 'hsl(var(--champagne-dark))' }} aria-hidden="true" />
        </motion.div>
      </div>

      <h3 className="display-3 mt-7">
        {confirmed
          ? de ? 'Ihr Termin steht' : 'Your appointment is set'
          : de ? 'Vielen Dank für Ihre Anfrage' : 'Thank you for your enquiry'}
      </h3>
      <p className="body-copy mx-auto mt-3 text-[14.5px]">
        {confirmed
          ? de
            ? `${firstName ? `${firstName}, wir` : 'Wir'} sehen uns am ${formatDateTime(confirmed.start, locale)} Uhr zu ${unitName}.`
            : `${firstName ? `${firstName}, we` : 'We'} will see you on ${formatDateTime(confirmed.start, locale)} about ${unitName}.`
          : de
          ? `${firstName ? `${firstName}, wir` : 'Wir'} melden uns in Kürze persönlich mit einem Terminvorschlag.`
          : `${firstName ? `${firstName}, we` : 'We'} will be in touch shortly with a suggested time.`}
      </p>

      {/*
        A calendar entry is offered only for a time that genuinely exists. While
        BoLaGio still has to propose one, putting "Termin in Kalender eintragen"
        here would place an appointment nobody has agreed to into the visitor's
        calendar — so there is no button, only the truthful sentence above.
      */}
      {confirmed && (
        <div className="mt-7 flex justify-center">
          <AddToCalendar event={appointmentEvent(confirmed, unitName, locale)} />
        </div>
      )}

      <p className="mx-auto mt-4 max-w-[42ch] text-[12px] leading-relaxed"
         style={{ color: 'hsl(var(--muted-foreground))' }}>
        {de
          ? 'Mit dieser Anfrage ist noch kein Mietverhältnis entstanden.'
          : 'This enquiry has not created a tenancy.'}
      </p>
      <div className="mt-8">
        <CtaButton variant="secondary" onClick={onClose}>{de ? 'Schließen' : 'Close'}</CtaButton>
      </div>
    </motion.div>
  );
}
