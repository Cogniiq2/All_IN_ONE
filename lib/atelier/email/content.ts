import type { Localized } from '../types';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * Atelier email copy and the owner decisions it waits for.
 *
 * Register: BoLaGio's "Sie", calm, facts before feelings, no exclamation
 * marks in subjects, no self-praise. Copy that depends on an owner decision
 * is `undefined` here and the sentence is OMITTED until it is set
 * (docs/platform-audit/07 §7.1.4). Search for `NEEDS CONFIRMATION`.
 * ══════════════════════════════════════════════════════════════════════════
 */

/**
 * M-07 — the VAT rate for Atelier tickets is not confirmed with the tax
 * adviser. NEEDS CONFIRMATION. While false, emails say "inkl. MwSt." and
 * never print a rate or an amount, whatever the edition row holds.
 */
export const ATELIER_VAT_CONFIRMED = false as boolean;

/**
 * B — "Kommt keine Buchung zustande, erstatten wir den vollen Betrag."
 * NEEDS CONFIRMATION (owner commitment). Undefined → sentence omitted.
 * The public success page (atelierCopy.success.reviewText) promises neither
 * a deadline nor an amount: "veranlassen wir die Erstattung", like the
 * ticket conditions. Once the owners confirm both, set this and the window
 * below and align that page in the same change.
 */
export const PAYMENT_PENDING_REFUND_COMMITMENT: Localized | undefined = undefined;

/** B — "spätestens bis morgen 12:00" / "innerhalb von 24 Stunden". NEEDS CONFIRMATION. */
export const PAYMENT_PENDING_RESPONSE_WINDOW: Localized | undefined = undefined;

/**
 * G — whether a guest who cannot make the new time gets a refund.
 * NEEDS CONFIRMATION (owners' policy). Undefined → the email invites a reply
 * and links the ticket conditions, and promises nothing.
 */
export const SCHEDULE_CHANGE_REFUND_OFFER: Localized | undefined = undefined;

/** I — the optional two-question feedback page (not built). Undefined → no link. */
export const ATELIER_FEEDBACK_URL: string | undefined = undefined;

export const ATELIER_MAIL = {
  labels: {
    evening: { de: 'Abend', en: 'Evening' },
    date: { de: 'Datum', en: 'Date' },
    times: { de: 'Einlass · Beginn · Ende', en: 'Doors · Start · End' },
    doors: { de: 'Einlass', en: 'Doors' },
    start: { de: 'Beginn', en: 'Start' },
    end: { de: 'Ende', en: 'End' },
    venue: { de: 'Ort', en: 'Venue' },
    guests: { de: 'Gäste', en: 'Guests' },
    order: { de: 'Bestellnummer', en: 'Order number' },
    paid: { de: 'Bezahlt', en: 'Paid' },
    amount: { de: 'Betrag', en: 'Amount' },
    refund: { de: 'Erstattung', en: 'Refund' },
    refundedSoFar: { de: 'Insgesamt erstattet', en: 'Refunded in total' },
    title: { de: 'Titel', en: 'Title' },
    theme: { de: 'Thema', en: 'Theme' },
    waitlistFor: { de: 'Warteliste für', en: 'Waiting list for' },
    seats: { de: 'Plätze', en: 'Seats' },
    kind: { de: 'Art', en: 'Kind' },
    groupSize: { de: 'Gruppengröße', en: 'Group size' },
    preferredDate: { de: 'Wunschtermin', en: 'Preferred date' },
    company: { de: 'Firma', en: 'Company' },
    reference: { de: 'Referenz', en: 'Reference' },
  },
  persons: (n: number): Localized => ({ de: n === 1 ? '1 Person' : `${n} Personen`, en: n === 1 ? '1 person' : `${n} people` }),
  places: (n: number): Localized => ({ de: n === 1 ? '1 Platz' : `${n} Plätze`, en: n === 1 ? '1 seat' : `${n} seats` }),
  approx: { de: 'ca. ', en: 'approx. ' },
  inclVat: { de: 'inkl. MwSt.', en: 'incl. VAT' },
  inclVatRate: (rate: string, amount: string): Localized => ({ de: `inkl. ${rate} % MwSt. (${amount})`, en: `incl. ${rate}% VAT (${amount})` }),
  section: {
    tickets: { de: 'Ihre Tickets', en: 'Your tickets' },
    ticketsIntro: {
      de: 'Zeigen Sie am Einlass einen Code pro Person – auf dem Telefon oder ausgedruckt.',
      en: 'Show one code per person at the door – on your phone or printed.',
    },
    arrival: { de: 'Anreise', en: 'Getting there' },
    included: { de: 'Inbegriffen', en: 'Included' },
    goodToKnow: { de: 'Gut zu wissen', en: 'Good to know' },
    conditions: { de: 'Stornierung & Beleg', en: 'Cancellation & receipt' },
    whatChanged: { de: 'Was sich ändert', en: 'What changes' },
    whatStays: { de: 'Was bleibt', en: 'What stays the same' },
    nextSteps: { de: 'Wie es weitergeht', en: 'What happens next' },
    yourEnquiry: { de: 'Ihre Anfrage', en: 'Your enquiry' },
  },
  actions: {
    openTickets: { de: 'Tickets online öffnen', en: 'Open tickets online' },
    yourTicket: { de: 'Ihr Ticket', en: 'Your ticket' },
    calendar: { de: 'Zum Kalender hinzufügen', en: 'Add to calendar' },
    directions: { de: 'Route öffnen', en: 'Directions' },
    toEvening: { de: 'Zum Abend', en: 'To the evening' },
    bookNow: { de: 'Jetzt buchen', en: 'Book now' },
    allDates: { de: 'Alle Termine', en: 'All dates' },
    terms: { de: 'Ticketbedingungen', en: 'ticket conditions' },
    feedback: { de: 'Zwei kurze Fragen beantworten', en: 'Answer two short questions' },
    openInControl: { de: 'In Control öffnen', en: 'Open in Control' },
  },
  arrivalText: {
    de: 'Die Galerie 26 liegt in der Schulstraße 1 in Bayreuth.',
    en: 'Galerie 26 is at Schulstraße 1 in Bayreuth.',
  },
  goodToKnow: {
    doors: {
      de: 'Bitte kommen Sie zum Einlass, damit wir pünktlich beginnen.',
      en: 'Please arrive when doors open so that we can start on time.',
    },
    clothes: {
      de: 'Farbe kann auf Kleidung gelangen – ziehen Sie am besten etwas an, das das verträgt.',
      en: 'Paint can find its way onto clothes – best wear something that can take it.',
    },
    age: (n: number): Localized => ({ de: `Teilnahme ab ${n} Jahren; bitte bringen Sie einen Ausweis mit.`, en: `Minimum age ${n}; please bring photo ID.` }),
  },
  conditions: {
    withLink: { de: ['Es gelten unsere ', '.'], en: ['Our ', ' apply.'] },
    withoutLink: {
      de: 'Es gelten die Ticketbedingungen, denen Sie bei der Buchung zugestimmt haben.',
      en: 'The ticket conditions you accepted when booking apply.',
    },
    receipt: {
      de: 'Diese E-Mail ist Ihre Zahlungsbestätigung. Eine Rechnung mit ausgewiesener MwSt. senden wir Ihnen gern auf Anfrage.',
      en: 'This email is your payment confirmation. We are happy to send an invoice showing VAT on request.',
    },
  },

  confirmation: {
    subject: (title: string, day: string): Localized => ({ de: `Ihre Tickets · ${title} · ${day}`, en: `Your tickets · ${title} · ${day}` }),
    headline: { de: 'Ihre Plätze sind gebucht.', en: 'Your seats are booked.' },
    lead: {
      de: 'wir freuen uns auf Sie. Ihre Zahlung ist bestätigt und Ihre Tickets sind ausgestellt – alles für den Abend finden Sie hier.',
      en: 'We look forward to seeing you. Your payment is confirmed and your tickets are issued – everything for the evening is below.',
    },
  },
  pending: {
    subject: (title: string): Localized => ({ de: `Zahlung eingegangen · ${title}`, en: `Payment received · ${title}` }),
    headline: { de: 'Ihre Zahlung ist eingegangen.', en: 'Your payment has arrived.' },
    lead: {
      de: 'vielen Dank. Ihre Zahlung ist bei uns eingegangen. Ihre Buchung prüfen wir gerade persönlich; die Tickets senden wir Ihnen, sobald sie ausgestellt sind.',
      en: 'Thank you. Your payment has reached us. We are checking your booking personally and will send your tickets as soon as they are issued.',
    },
    nothingToDo: { de: 'Sie müssen nichts weiter tun.', en: 'There is nothing more you need to do.' },
    personal: { de: 'Wir melden uns persönlich bei Ihnen.', en: 'We will be in touch with you personally.' },
    notYet: {
      de: 'Diese E-Mail ist noch keine Buchungsbestätigung und enthält keine Tickets.',
      en: 'This email is not yet a booking confirmation and contains no tickets.',
    },
  },
  reminder: {
    subject: (doors: string): Localized => ({ de: `Morgen Abend im Atelier · Einlass ${doors}`, en: `Tomorrow evening at the Atelier · doors ${doors}` }),
    headline: { de: 'Bis morgen im Atelier.', en: 'See you tomorrow at the Atelier.' },
    lead: { de: 'morgen ist es so weit. Hier ist alles Wichtige auf einen Blick.', en: 'Tomorrow is the evening. Here is everything you need at a glance.' },
  },
  change: {
    subject: (title: string, day: string): Localized => ({ de: `Änderung: ${title} am ${day}`, en: `Change: ${title} on ${day}` }),
    headline: { de: 'Eine Änderung zu Ihrem Abend.', en: 'A change to your evening.' },
    lead: { de: 'zu Ihrem Atelier-Abend gibt es eine Änderung.', en: 'There is a change to your Atelier evening.' },
    stays: { de: 'Ihre Tickets bleiben gültig. Sie müssen nichts tun.', en: 'Your tickets remain valid. There is nothing you need to do.' },
    reply: {
      de: 'Passt Ihnen die Änderung nicht, antworten Sie einfach auf diese E-Mail – wir finden gemeinsam eine Lösung nach unseren Ticketbedingungen.',
      en: 'If the change does not suit you, simply reply to this email – we will find a solution together under our ticket conditions.',
    },
  },
  cancelled: {
    subject: (title: string, day: string): Localized => ({ de: `Abgesagt: ${title} · ${day}`, en: `Cancelled: ${title} · ${day}` }),
    headline: { de: 'Der Abend findet leider nicht statt.', en: 'Unfortunately, the evening will not take place.' },
    lead: (day: string): Localized => ({
      de: `der Atelier-Abend am ${day} findet leider nicht statt. Ihre Tickets sind damit ungültig.`,
      en: `Unfortunately, the Atelier evening on ${day} will not take place. Your tickets are therefore no longer valid.`,
    }),
    refund: (amount: string): Localized => ({
      de: `Die Erstattung von ${amount} veranlassen wir. Sie erhalten eine Bestätigung, sobald die Erstattung durchgeführt ist.`,
      en: `We are arranging the refund of ${amount}. You will receive a confirmation as soon as the refund has been made.`,
    }),
    sorry: { de: 'Das tut uns leid.', en: 'We are sorry.' },
  },
  cancellationAccepted: {
    subject: (order: string): Localized => ({ de: `Stornierung bestätigt · ${order}`, en: `Cancellation confirmed · ${order}` }),
    headline: { de: 'Ihre Stornierung ist bestätigt.', en: 'Your cancellation is confirmed.' },
    lead: { de: 'Ihre Stornierung ist bestätigt. Ihre Tickets sind damit ungültig.', en: 'Your cancellation is confirmed. Your tickets are therefore no longer valid.' },
    refund: (amount: string): Localized => ({
      de: `Die Erstattung von ${amount} veranlassen wir jetzt. Sie erhalten eine Bestätigung, sobald sie durchgeführt ist.`,
      en: `We are arranging the refund of ${amount} now. You will receive a confirmation as soon as it has been made.`,
    }),
    noRefund: {
      de: 'Eine Erstattung ist nach unseren Ticketbedingungen in diesem Fall nicht vorgesehen.',
      en: 'Under our ticket conditions, no refund is provided in this case.',
    },
  },
  refundPending: {
    subject: (order: string): Localized => ({ de: `Ihre Erstattung ist in Bearbeitung · ${order}`, en: `Your refund is being processed · ${order}` }),
    headline: { de: 'Ihre Erstattung ist in Bearbeitung.', en: 'Your refund is being processed.' },
    lead: (amount: string): Localized => ({
      de: `die Erstattung von ${amount} ist veranlasst, aber noch nicht abgeschlossen. Sobald der Zahlungsdienstleister sie bestätigt, erhalten Sie eine weitere E-Mail.`,
      en: `The refund of ${amount} has been initiated but is not complete yet. As soon as the payment provider confirms it, you will receive another email.`,
    }),
  },
  refunded: {
    subject: (order: string): Localized => ({ de: `Erstattung durchgeführt · ${order}`, en: `Refund completed · ${order}` }),
    headline: { de: 'Ihre Erstattung ist durchgeführt.', en: 'Your refund has been made.' },
    lead: (amount: string, title: string): Localized => ({
      de: `wir haben ${amount} für „${title}“ auf Ihr Zahlungsmittel erstattet.`,
      en: `We have refunded ${amount} for “${title}” to your payment method.`,
    }),
    timing: {
      de: 'Je nach Bank dauert es einige Werktage, bis die Gutschrift sichtbar ist.',
      en: 'Depending on your bank, it can take a few working days for the credit to appear.',
    },
    // Ticket validity is NOT stated here: a refund does not by itself decide
    // which tickets stay valid (a fee-reduced cancellation is partial too).
    full: { de: 'Damit ist der gesamte Betrag Ihrer Bestellung erstattet.', en: 'The full amount of your order has now been refunded.' },
    partial: {
      de: 'Es handelt sich um eine Teilerstattung des Bestellbetrags.',
      en: 'This is a partial refund of the order amount.',
    },
  },
  refundFailed: {
    subject: (order: string): Localized => ({ de: `Ihre Erstattung · ${order}`, en: `Your refund · ${order}` }),
    headline: { de: 'Wir melden uns persönlich.', en: 'We will be in touch personally.' },
    lead: {
      de: 'wir konnten Ihre Erstattung nicht automatisch durchführen. Wir kümmern uns darum und melden uns persönlich bei Ihnen.',
      en: 'We could not complete your refund automatically. We are taking care of it and will contact you personally.',
    },
  },
  waitlistJoined: {
    subject: { de: 'Sie stehen auf der Warteliste', en: 'You are on the waiting list' },
    headline: { de: 'Sie stehen auf der Warteliste.', en: 'You are on the waiting list.' },
    leadFor: (title: string): Localized => ({ de: `Sie stehen auf der Warteliste für „${title}“.`, en: `You are on the waiting list for “${title}”.` }),
    leadGeneral: { de: 'Sie stehen auf unserer Warteliste für die nächsten Atelier-Abende.', en: 'You are on our waiting list for the next Atelier evenings.' },
    body: {
      de: 'Damit ist kein Platz reserviert. Wird etwas frei oder öffnet ein neuer Abend, schreiben wir Ihnen – Plätze gehen dann an die Ersten, die buchen. Keine Zahlung, keine Verpflichtung.',
      en: 'This does not reserve a seat. If a seat becomes free or a new evening opens, we will write to you – seats then go to whoever books first. No payment, no obligation.',
    },
  },
  waitlistOpening: {
    subject: (title: string): Localized => ({ de: `Plätze frei: ${title}`, en: `Seats available: ${title}` }),
    headline: { de: 'Es ist wieder Platz.', en: 'There is room again.' },
    lead: (n: number, title: string, day: string): Localized => ({
      de: `für „${title}“ am ${day} ${n === 1 ? 'ist wieder 1 Platz' : `sind wieder ${n} Plätze`} frei.`,
      en: `${n === 1 ? '1 seat is' : `${n} seats are`} available again for “${title}” on ${day}.`,
    }),
    fairness: {
      de: 'Wir können keinen Platz zurückhalten: Wer zuerst bucht, erhält ihn. Diese Nachricht geht an mehrere Personen auf der Warteliste.',
      en: 'We cannot hold a seat: whoever books first gets it. This message goes to several people on the waiting list.',
    },
  },
  /** D-7: the general ("next evening") waitlist, told ONCE about one evening on sale. */
  waitlistNextEvening: {
    subject: (title: string): Localized => ({ de: `Neuer Atelier-Abend: ${title}`, en: `A new Atelier evening: ${title}` }),
    headline: { de: 'Ein Abend ist offen.', en: 'An evening is open.' },
    lead: (n: number, title: string, day: string): Localized => ({
      de: `für „${title}“ am ${day} ${n === 1 ? 'ist 1 Platz' : `sind ${n} Plätze`} frei. Sie hatten uns gebeten, Ihnen vom nächsten Atelier-Abend zu schreiben.`,
      en: `${n === 1 ? '1 seat is' : `${n} seats are`} available for “${title}” on ${day}. You asked us to tell you about the next Atelier evening.`,
    }),
    once: {
      de: 'Diese Nachricht schicken wir Ihnen einmal. Möchten Sie auch von späteren Abenden hören, tragen Sie sich danach einfach erneut in die Warteliste ein.',
      en: 'We send this message once. If you would like to hear about later evenings too, simply join the waiting list again afterwards.',
    },
  },
  enquiry: {
    subject: { de: 'Ihre Anfrage für einen privaten Atelier-Abend', en: 'Your private Atelier enquiry' },
    headline: { de: 'Danke für Ihre Anfrage.', en: 'Thank you for your enquiry.' },
    lead: { de: 'vielen Dank für Ihre Anfrage. Sie ist bei uns eingegangen.', en: 'Thank you for your enquiry. It has reached us.' },
    notReservation: { de: 'Ihre Anfrage ist noch keine Reservierung.', en: 'Your enquiry is not yet a reservation.' },
    next: {
      de: 'Wir prüfen Termin und Möglichkeiten und schicken Ihnen ein persönliches Angebot.',
      en: 'We will check the date and the options and send you a personal proposal.',
    },
  },
  thankYou: {
    subject: { de: 'Danke für Ihren Abend im Atelier', en: 'Thank you for your evening at the Atelier' },
    headline: { de: 'Danke für den Abend.', en: 'Thank you for the evening.' },
    lead: (title: string): Localized => ({
      de: `danke, dass Sie bei „${title}“ dabei waren. Wir hoffen, Sie hatten einen schönen Abend an der Leinwand – und Ihr Bild findet einen guten Platz.`,
      en: `Thank you for joining “${title}”. We hope you enjoyed your evening at the canvas – and that your picture finds a good place.`,
    }),
    feedback: {
      de: 'Wenn Sie mögen, sagen Sie uns in zwei kurzen Fragen, was wir besser machen können.',
      en: 'If you like, tell us in two short questions what we could do better.',
    },
  },
  internal: {
    enquirySubject: (kind: string, n: number, who: string): string => `Atelier-Anfrage: ${kind} · ${n} Gäste · ${who}`,
    corporateSubject: (n: number, who: string): string => `Firmenanfrage Atelier · ${n} Gäste · ${who}`,
    enquiryHeadline: 'Neue Atelier-Anfrage.',
    enquiryReason: 'Eine private oder Firmenanfrage ist eingegangen und wartet auf eine persönliche Antwort.',
    reviewSubject: (order: string): string => `Atelier: Bestellung prüfen · ${order}`,
    reviewHeadline: 'Bestellung prüfen.',
    reviewLead: 'Für diese Bestellung ist eine Zahlung eingegangen, die nicht automatisch zu Tickets geführt hat. Es wurden keine Tickets ausgestellt; eine Erstattung erfolgt nur über Control.',
    alertSubject: (title: string, ref: string): string => `Atelier · ${title} · ${ref}`,
    division: 'Atelier',
    privacy: 'Gastdaten (E-Mail, Telefon, Nachricht) stehen nur in Control. Antworten an den Gast über „Antworten“ – die Antwortadresse ist gesetzt.',
  },
  /** One-line reasons for order_review, by code. Unknown codes are shown as the code. */
  reviewReasons: {
    amount_mismatch: 'Der bezahlte Betrag weicht vom Bestellbetrag ab.',
    currency_mismatch: 'Die Zahlung ist in einer anderen Währung eingegangen.',
    mode_mismatch: 'Test- und Live-Modus von Zahlung und Bestellung passen nicht zusammen.',
    payment_intent_missing: 'Die Zahlung trägt keine gültige Stripe-Zahlungsreferenz.',
    capacity_lost_after_hold: 'Die Reservierung war abgelaufen und die Plätze sind inzwischen vergeben.',
    edition_not_published: 'Der Abend ist nicht (mehr) veröffentlicht.',
    partial_refund: 'Die Bestellung wurde teilweise erstattet.',
  } as Record<string, string>,
} as const;
