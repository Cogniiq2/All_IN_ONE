import type { Localized } from './types';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * BoLaGio Atelier — public copy and the launch switch.
 *
 * Register: BoLaGio's "Sie", calm, specific. No invented history ("seit
 * Jahren"), no invented reviews, no artificial scarcity, no artist or DJ
 * named here: people appear only from confirmed edition data.
 *
 * Adapted from the drink-paint copy (src/content/de) — its "du" register
 * rewritten, its facts kept only where the owners' brief states them.
 * ══════════════════════════════════════════════════════════════════════════
 */

/**
 * The launch switch — like GALLERY.indexable. While false:
 *   - /atelier/* answers but is `noindex` and absent from the sitemap,
 *   - the homepage Chapter III section and the Galerie 26 link are hidden.
 * The owners switch it on with the publication approval (operations.md §F).
 * Ticket SALES are a separate gate (ATELIER_SALES_ENABLED, lib/atelier/config.ts).
 */
export const ATELIER_SITE = {
  announced: false,
} as const;

export const atelierCopy = {
  meta: {
    title: { de: 'BoLaGio Atelier — Drink & Paint in Bayreuth', en: 'BoLaGio Atelier — Drink & Paint in Bayreuth' },
    description: {
      de: 'Geführte Malabende in der Galerie 26, Schulstraße 1, Bayreuth: Leinwand, Material, Anleitung und ein Welcome Drink. Ein Abend von BoLaGio, in Zusammenarbeit mit der Galerie 26.',
      en: 'Guided painting evenings at Galerie 26, Schulstraße 1, Bayreuth: canvas, materials, guidance and a welcome drink. An evening by BoLaGio, in collaboration with Galerie 26.',
    },
  },
  chapter: { de: 'Kapitel III', en: 'Chapter III' },
  name: 'BoLaGio Atelier',
  subtitle: 'Drink & Paint',
  collaboration: { de: 'In Zusammenarbeit mit der Galerie 26', en: 'In collaboration with Galerie 26' },
  hero: {
    headline: { de: 'Ein Abend an der Leinwand, mitten in der Galerie.', en: 'An evening at the canvas, inside the gallery.' },
    lede: {
      de: 'Rund zwanzig Gäste, ein langer Tisch, ein Motiv und genug Anleitung, dass niemand vorher malen können muss. Das Bild nehmen Sie mit nach Hause.',
      en: 'Around twenty guests, one long table, one motif — and enough guidance that nobody needs to know how to paint. The picture goes home with you.',
    },
    nextLabel: { de: 'Nächster Abend', en: 'Next evening' },
    noneYet: { de: 'Die ersten Termine werden gerade festgelegt.', en: 'The first dates are being set.' },
    noneYetSub: {
      de: 'Tragen Sie sich ein, und wir schreiben Ihnen, sobald ein Abend buchbar ist.',
      en: 'Leave your address and we will write as soon as an evening can be booked.',
    },
  },
  formats: {
    eyebrow: { de: 'Zwei Formate', en: 'Two formats' },
    title: { de: 'Session oder After Dark', en: 'Session or After Dark' },
    lede: {
      de: 'Die Atelier Session ist der geführte Malabend. After Dark dauert länger, hat einen Gast-DJ und ein Thema.',
      en: 'The Atelier Session is the guided painting evening. After Dark runs longer, with a guest DJ and a theme.',
    },
    perPerson: { de: 'pro Person, inkl. MwSt.', en: 'per person, incl. VAT' },
    hours: (minutes: number): Localized => {
      const h = minutes / 60;
      const n = Number.isInteger(h) ? String(h) : String(h).replace('.', ',');
      return { de: `rund ${n} Stunden`, en: `about ${String(h)} hours` };
    },
  },
  editions: {
    eyebrow: { de: 'Kommende Abende', en: 'Upcoming evenings' },
    title: { de: 'Termine', en: 'Dates' },
    empty: { de: 'Gerade ist kein Abend zur Buchung geöffnet.', en: 'No evening is open for booking right now.' },
    seats: (n: number): Localized => ({ de: n === 1 ? '1 Platz frei' : `${n} Plätze frei`, en: n === 1 ? '1 seat left' : `${n} seats left` }),
    states: {
      available: { de: 'Buchbar', en: 'Available' },
      few: { de: 'Wenige Plätze', en: 'Few seats' },
      sold_out: { de: 'Ausgebucht', en: 'Fully booked' },
      coming_soon: { de: 'Buchung bald möglich', en: 'Booking opens soon' },
      closed: { de: 'Buchung geschlossen', en: 'Booking closed' },
      past: { de: 'Vorbei', en: 'Past' },
      cancelled: { de: 'Abgesagt', en: 'Cancelled' },
      not_on_sale: { de: 'Noch nicht buchbar', en: 'Not yet bookable' },
      // A-30: the evening is real, ticket sales are closed on this deployment.
      announced: { de: 'Buchung noch nicht geöffnet', en: 'Booking not open yet' },
    } as Record<string, Localized>,
    details: { de: 'Zum Abend', en: 'View evening' },
    all: { de: 'Alle Termine', en: 'All dates' },
  },
  gallery: {
    eyebrow: { de: 'Der Ort', en: 'The place' },
    title: { de: 'Gemalt wird in der Galerie 26', en: 'Painted inside Galerie 26' },
    text: {
      de: 'Die Abende finden in der Galerie 26 in der Schulstraße 1 statt, umgeben von Originalen. Der Eintritt in die Ausstellung ist im Ticket enthalten.',
      en: 'The evenings take place at Galerie 26, Schulstraße 1, surrounded by original works. Access to the exhibition is included in the ticket.',
    },
    link: { de: 'Zur Galerie 26', en: 'Visit Galerie 26' },
  },
  included: {
    eyebrow: { de: 'Im Ticket enthalten', en: 'Included in the ticket' },
    title: { de: 'Sie bringen nichts mit.', en: 'You bring nothing.' },
  },
  evening: {
    eyebrow: { de: 'Der Abend', en: 'The evening' },
    title: { de: 'So läuft es ab', en: 'How it runs' },
    steps: [
      { title: { de: 'Ankommen', en: 'Arrive' }, text: { de: 'Einlass vor Beginn. Ein Welcome Drink, ein Platz am Tisch, die Leinwand steht bereit.', en: 'Doors open before the start. A welcome drink, a seat at the table, the canvas ready.' } },
      { title: { de: 'Das Motiv', en: 'The motif' }, text: { de: 'Schritt für Schritt angeleitet. Wer abweichen möchte, darf das.', en: 'Guided step by step. Anyone who wants to stray may.' } },
      { title: { de: 'Zeit', en: 'Time' }, text: { de: 'Gespräche, Musik, ein zweites Glas an der Bar. Niemand hat es eilig.', en: 'Conversation, music, a second glass at the bar. Nobody is in a hurry.' } },
      { title: { de: 'Mitnehmen', en: 'Take it home' }, text: { de: 'Das fertige Bild gehört Ihnen.', en: 'The finished picture is yours.' } },
    ] as { title: Localized; text: Localized }[],
  },
  private: {
    eyebrow: { de: 'Private & Firmen', en: 'Private & corporate' },
    title: { de: 'Das Atelier für Ihre Gruppe', en: 'The Atelier for your group' },
    text: {
      de: 'Geburtstag, Teamabend oder ein Anlass, der mehr verdient als ein Restaurant: Wir öffnen das Atelier exklusiv für Ihre Gruppe, mit eigenem Motiv und eigenem Tempo.',
      en: 'A birthday, a team evening or an occasion that deserves more than a restaurant: we open the Atelier exclusively for your group, with your own motif and pace.',
    },
    cta: { de: 'Privaten Abend anfragen', en: 'Enquire about a private evening' },
    kinds: {
      private_atelier: { de: 'Private Atelier', en: 'Private Atelier' },
      corporate_atelier: { de: 'Corporate Atelier', en: 'Corporate Atelier' },
      private_after_dark: { de: 'Private After Dark', en: 'Private After Dark' },
      other: { de: 'Etwas anderes', en: 'Something else' },
    } as Record<string, Localized>,
    priceNote: { de: 'Unverbindlicher Richtwert, das Angebot folgt nach Ihrer Anfrage.', en: 'Indicative, non-binding; the offer follows your enquiry.' },
    fromPrice: { de: 'ab', en: 'from' },
  },
  waitlist: {
    title: { de: 'Benachrichtigt werden', en: 'Be notified' },
    text: { de: 'Eine E-Mail, sobald ein Abend buchbar ist oder ein Platz frei wird. Keine Zahlung, keine Verpflichtung, kein Newsletter.', en: 'One email as soon as an evening opens or a seat becomes free. No payment, no obligation, no newsletter.' },
    name: { de: 'Name', en: 'Name' },
    email: { de: 'E-Mail', en: 'Email' },
    consent: {
      de: 'Ich möchte zu Atelier-Terminen per E-Mail benachrichtigt werden. Die Einwilligung kann ich jederzeit widerrufen.',
      en: 'I would like to be notified about Atelier dates by email. I can withdraw consent at any time.',
    },
    submit: { de: 'Eintragen', en: 'Notify me' },
    done: { de: 'Danke. Wir melden uns, sobald sich etwas tut.', en: 'Thank you. We will write as soon as something opens.' },
    unavailable: { de: 'Die Liste ist noch nicht geöffnet. Schreiben Sie uns gern direkt.', en: 'The list is not open yet. Please write to us directly.' },
  },
  checkout: {
    title: { de: 'Plätze buchen', en: 'Book seats' },
    quantity: { de: 'Anzahl Plätze', en: 'Seats' },
    firstName: { de: 'Vorname', en: 'First name' },
    lastName: { de: 'Nachname', en: 'Last name' },
    email: { de: 'E-Mail für die Tickets', en: 'Email for your tickets' },
    total: { de: 'Gesamt', en: 'Total' },
    terms: {
      before: { de: 'Ich habe die ', en: 'I have read and accept the ' },
      link: { de: 'Ticketbedingungen', en: 'ticket conditions' },
      after: { de: ' gelesen und akzeptiere sie.', en: '.' },
    },
    // LEGAL REVIEW REQUIRED before sales (docs/atelier/operations.md §legal):
    // whether a guided painting evening falls under § 312g Abs. 2 Nr. 9 BGB.
    withdrawal: {
      de: 'Bei Veranstaltungen mit festem Termin besteht kein gesetzliches Widerrufsrecht (§ 312g Abs. 2 Nr. 9 BGB).',
      en: 'For events on a specific date there is no statutory right of withdrawal (§ 312g (2) no. 9 BGB).',
    },
    marketing: { de: 'Ich möchte gelegentlich über neue Atelier-Abende informiert werden (optional).', en: 'I would like to hear about new Atelier evenings occasionally (optional).' },
    pay: { de: 'Zahlungspflichtig buchen', en: 'Book and pay' },
    payNote: { de: 'Weiter zur sicheren Bezahlung bei Stripe. Ihre Plätze sind 30 Minuten für Sie reserviert.', en: 'On to secure payment with Stripe. Your seats are held for 30 minutes.' },
    salesClosed: { de: 'Die Buchung ist noch nicht geöffnet.', en: 'Booking is not open yet.' },
    errors: {
      capacity: { de: 'So viele Plätze sind nicht mehr frei.', en: 'That many seats are no longer available.' },
      generic: { de: 'Das hat nicht geklappt. Bitte versuchen Sie es erneut.', en: 'That did not work. Please try again.' },
      invalid: { de: 'Bitte prüfen Sie Ihre Angaben.', en: 'Please check your details.' },
      closed: { de: 'Für diesen Abend ist die Buchung nicht geöffnet.', en: 'Booking is not open for this evening.' },
      rate: { de: 'Zu viele Versuche. Bitte warten Sie eine Minute.', en: 'Too many attempts. Please wait a minute.' },
    },
  },
  success: {
    paidTitle: { de: 'Ihre Plätze sind gebucht.', en: 'Your seats are booked.' },
    paidText: { de: 'Die Bestätigung mit Ihren QR-Tickets ist unterwegs an', en: 'Your confirmation with QR tickets is on its way to' },
    pendingTitle: { de: 'Ihre Zahlung wird bestätigt.', en: 'Your payment is being confirmed.' },
    pendingText: {
      de: 'Stripe hat uns die Zahlung noch nicht bestätigt. Diese Seite aktualisiert sich; Ihre Tickets kommen per E-Mail, sobald die Bestätigung vorliegt.',
      en: 'Stripe has not confirmed the payment to us yet. This page refreshes; your tickets arrive by email once it is confirmed.',
    },
    reviewTitle: { de: 'Wir prüfen Ihre Buchung persönlich.', en: 'We are checking your booking personally.' },
    // Aligned with the ticket conditions' wording ("… veranlassen wir"): no
    // response time and no refund deadline is promised until the owners set
    // one there. NEEDS CONFIRMATION (lib/atelier/email/content.ts:
    // PAYMENT_PENDING_REFUND_COMMITMENT / _RESPONSE_WINDOW).
    reviewText: {
      de: 'Ihre Zahlung ist eingegangen, konnte aber nicht automatisch zugeordnet werden. Wir prüfen die Buchung persönlich und melden uns bei Ihnen. Können wir keinen Platz bestätigen, veranlassen wir die Erstattung.',
      en: 'Your payment arrived but could not be matched automatically. We are checking the booking personally and will contact you. If we cannot confirm a seat, we will arrange the refund.',
    },
    unknownTitle: { de: 'Wir finden diese Buchung nicht.', en: 'We cannot find this booking.' },
    unknownText: { de: 'Falls Sie bezahlt haben, schreiben Sie uns bitte mit Ihrer Stripe-Quittung.', en: 'If you have paid, please write to us with your Stripe receipt.' },
    reference: { de: 'Buchungsnummer', en: 'Booking number' },
  },
  /** /atelier/tickets/[token] — the signed ticket page (07 §7.3, D-6). */
  ticket: {
    metaTitle: 'Ihre Tickets — BoLaGio Atelier',
    eyebrow: { de: 'Ihre Tickets', en: 'Your tickets' },
    seat: (n: number, of: number): Localized => ({ de: `Platz ${n} von ${of}`, en: `Seat ${n} of ${of}` }),
    seats: { de: 'Plätze', en: 'Seats' },
    reference: { de: 'Buchungsnummer', en: 'Booking number' },
    code: { de: 'Ticketcode', en: 'Ticket code' },
    qrLabel: (n: number): Localized => ({ de: `QR-Code für Platz ${n}`, en: `QR code for seat ${n}` }),
    states: {
      valid: { de: 'Gültig', en: 'Valid' },
      checked_in: { de: 'Eingecheckt', en: 'Checked in' },
      refunded: { de: 'Erstattet', en: 'Refunded' },
      cancelled: { de: 'Storniert', en: 'Cancelled' },
    } as Record<string, Localized>,
    /** Why a ticket shows no QR code. */
    noQr: {
      checked_in: { de: 'Dieses Ticket wurde am Einlass bereits verwendet.', en: 'This ticket has already been used at the door.' },
      refunded: { de: 'Dieses Ticket wurde erstattet und ist nicht mehr gültig.', en: 'This ticket was refunded and is no longer valid.' },
      cancelled: { de: 'Dieses Ticket ist nicht mehr gültig.', en: 'This ticket is no longer valid.' },
    } as Record<string, Localized>,
    eventCancelled: {
      de: 'Dieser Abend wurde abgesagt. Ihre Tickets sind nicht mehr gültig.',
      en: 'This evening has been cancelled. Your tickets are no longer valid.',
    },
    door: {
      de: 'Am Einlass zeigen Sie den QR-Code auf Ihrem Telefon. Jeder Code gilt für einen Platz und einmal.',
      en: 'At the door, show the QR code on your phone. Each code is for one seat and works once.',
    },
    calendar: { de: 'Zum Kalender hinzufügen', en: 'Add to calendar' },
    directions: { de: 'Wegbeschreibung', en: 'Directions' },
    live: {
      de: 'Diese Seite zeigt den aktuellen Stand Ihrer Buchung. Teilen Sie den Link nur mit Personen, die mit Ihnen kommen.',
      en: 'This page shows the current state of your booking. Share the link only with people coming with you.',
    },
    demoNote: {
      de: 'Vorschau · Beispieldaten. Kein echtes Ticket: Bestellung, Codes und QR-Codes sind Demonstrationsdaten und werden am Einlass nicht angenommen.',
      en: 'Preview · demo data. Not a real ticket: the order, codes and QR codes are demonstration data and are not accepted at the door.',
    },
    demoStates: { de: 'Weitere Zustände', en: 'Other states' },
  },
  cancelled: {
    title: { de: 'Die Zahlung wurde abgebrochen.', en: 'The payment was cancelled.' },
    text: { de: 'Es wurde nichts berechnet. Ihre Plätze werden wieder freigegeben.', en: 'Nothing was charged. Your seats are being released.' },
    back: { de: 'Zurück zum Abend', en: 'Back to the evening' },
  },
  vouchers: {
    title: { de: 'Gutscheine', en: 'Gift vouchers' },
    text: {
      de: 'Atelier-Gutscheine sind noch nicht erhältlich. Wir geben sie erst aus, wenn Gültigkeit, Einlösung und Abrechnung sauber geregelt sind.',
      en: 'Atelier gift vouchers are not available yet. We will offer them once validity, redemption and accounting are properly settled.',
    },
  },
  facts: {
    doors: { de: 'Einlass', en: 'Doors' },
    start: { de: 'Beginn', en: 'Start' },
    end: { de: 'Ende', en: 'End' },
    venue: { de: 'Ort', en: 'Venue' },
    price: { de: 'Preis', en: 'Price' },
    age: (n: number): Localized => ({ de: `Ab ${n} Jahren, Ausweis bitte mitbringen.`, en: `Minimum age ${n}; please bring ID.` }),
    artist: { de: 'Anleitung', en: 'Guided by' },
    dj: { de: 'DJ', en: 'DJ' },
    host: { de: 'Gastgeber', en: 'Host' },
  },
  placeholder: { de: 'Platzhalter — echte Fotografie folgt', en: 'Placeholder — real photography to follow' },
  /** Staging preview only (ATELIER_PREVIEW, lib/atelier/preview.ts). Never rendered in production. */
  preview: {
    badge: { de: 'Vorschau', en: 'Preview' },
    banner: {
      de: 'Staging-Vorschau. Termine, Preise und freie Plätze sind Demonstrationsdaten. Nichts wird verkauft, gespeichert oder versendet.',
      en: 'Staging preview. Dates, prices and seats are demonstration data. Nothing is sold, stored or sent.',
    },
    bannerShort: { de: 'Demonstrationsdaten. Nichts wird verkauft oder gespeichert.', en: 'Demonstration data. Nothing is sold or stored.' },
    formNote: {
      de: 'Vorschau: Absenden ist deaktiviert. Es werden keine Daten gespeichert oder versendet.',
      en: 'Preview: sending is switched off. No data is stored or sent.',
    },
    checkoutCta: { de: 'Checkout-Vorschau ansehen', en: 'View the checkout preview' },
    checkoutNote: {
      de: 'Vorschau des Checkouts. Es wird keine Bestellung angelegt und keine Zahlung gestartet; Ihre Eingaben verlassen diese Seite nicht. Die Schaltfläche zeigt nur die Bestätigungsseite.',
      en: 'Checkout preview. No order is created and no payment starts; what you type never leaves this page. The button only shows the confirmation page.',
    },
    pay: { de: 'Weiter zur Bestätigungs-Vorschau', en: 'On to the confirmation preview' },
    termsPending: { de: ' (in der Vorschau noch nicht veröffentlicht)', en: ' (not yet published in the preview)' },
    successNote: {
      de: 'Vorschau, keine echte Buchung. So sieht die Seite aus, nachdem Stripe die Zahlung bestätigt hat und die Tickets ausgestellt sind.',
      en: 'Preview, not a real booking. This is how the page looks once Stripe has confirmed the payment and the tickets are issued.',
    },
    states: { de: 'Weitere Zustände', en: 'Other states' },
    stateNames: {
      paid: { de: 'bezahlt', en: 'paid' },
      pending: { de: 'Zahlung ausstehend', en: 'payment pending' },
      review: { de: 'in Prüfung', en: 'in review' },
      unknown: { de: 'unbekannt', en: 'unknown' },
    } as Record<string, Localized>,
    demoEmail: 'd…@example.invalid',
  },
  faqTitle: { de: 'Häufige Fragen zum Atelier', en: 'Atelier FAQ' },
} as const;

/**
 * FAQ — only answers backed by the brief. Policy answers that are not yet
 * decided (cancellation, transfer) say so; they never invent a deadline.
 */
export const atelierFaq: { q: Localized; a: Localized }[] = [
  {
    q: { de: 'Muss ich malen können?', en: 'Do I need to know how to paint?' },
    a: { de: 'Nein. Das Motiv wird Schritt für Schritt angeleitet, und wer nicht weiterkommt, bekommt Hilfe.', en: 'No. The motif is guided step by step, and anyone who gets stuck gets help.' },
  },
  {
    q: { de: 'Was ist im Ticket enthalten?', en: 'What does the ticket include?' },
    a: { de: 'Leinwand, Malmaterial, die Anleitung, ein Welcome Drink, Wasser und der Zugang zur Galerie 26. Das fertige Bild nehmen Sie mit.', en: 'Canvas, materials, guidance, a welcome drink, water and access to Galerie 26. You take the finished picture home.' },
  },
  {
    q: { de: 'Wie lange dauert ein Abend?', en: 'How long is an evening?' },
    a: { de: 'Die Atelier Session rund drei Stunden, After Dark rund dreieinhalb. Die genauen Zeiten stehen bei jedem Termin.', en: 'The Atelier Session about three hours, After Dark about three and a half. Exact times are listed for each date.' },
  },
  {
    q: { de: 'Wo findet es statt?', en: 'Where does it take place?' },
    a: { de: 'In der Galerie 26, Schulstraße 1, 95444 Bayreuth.', en: 'At Galerie 26, Schulstraße 1, 95444 Bayreuth.' },
  },
  {
    q: { de: 'Wie erhalte ich meine Tickets?', en: 'How do I receive my tickets?' },
    a: { de: 'Nach bestätigter Zahlung per E-Mail, mit einem eigenen QR-Code pro Platz. Am Einlass genügt das Telefon.', en: 'By email once payment is confirmed, with a QR code per seat. Your phone is enough at the door.' },
  },
  {
    q: { de: 'Kann ich stornieren oder mein Ticket übertragen?', en: 'Can I cancel or transfer my ticket?' },
    a: {
      de: 'Die Regeln zu Stornierung und Übertragung werden vor Verkaufsstart in den Ticketbedingungen festgelegt und hier veröffentlicht.',
      en: 'Cancellation and transfer rules will be set in the ticket conditions before sales open and published here.',
    },
  },
  {
    q: { de: 'Kann ich das Atelier für eine Gruppe buchen?', en: 'Can I book the Atelier for a group?' },
    a: { de: 'Ja, als privaten oder Firmenabend. Schreiben Sie uns über die Seite „Private Events“; wir antworten mit einem Vorschlag.', en: 'Yes, as a private or corporate evening. Write to us via the Private Events page; we will reply with a proposal.' },
  },
];
