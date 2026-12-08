/**
 * BoLaGio — central brand, contact and legal constants.
 *
 * ══════════════════════════════════════════════════════════════════════════
 * CONTENT TOKENS
 *
 * Every value tagged `NEEDS CONFIRMATION` is provisional and must be replaced
 * with verified information from the owners before this site goes to
 * production. Nothing outside this file should hardcode a brand fact.
 *
 * Values that are still unknown are exported as `null`. Components must treat
 * `null` as "do not render this at all" — never as "render an empty slot" and
 * never as an invitation to invent a value.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const brand = {
  /** Legal + display name. Capitalisation is deliberate: Bo · La · Gio. */
  name: 'BoLaGio',
  /** The three letters of the monogram. Their meaning is intentionally not
   *  stated anywhere in the UI until the owners supply the real story. */
  monogram: ['B', 'L', 'G'] as const,
  city: 'Bayreuth',
  region: 'Oberfranken, Bayern',
  country: 'Deutschland',
} as const;

/**
 * The canonical production origin, confirmed by the owners (7 Dec 2026):
 * https://bolagio-residences.de — without www. The www host must permanently
 * redirect here (configured at the domain, not in this application).
 * The single source of truth for canonical URLs, hreflang, sitemap, robots,
 * structured data, Open Graph, payment return URLs, email links and the
 * Galerie 26 QR codes. Never use the former placeholder domain bolagio.de —
 * it is not owned by BoLaGio.
 */
export const SITE_URL = 'https://bolagio-residences.de';

/** The bare host of SITE_URL, for visitor-facing text ("book directly on …"). */
export const SITE_HOST = new URL(SITE_URL).host;

/**
 * Contact channels.
 *
 * `email` is the owners' official company address (confirmed 8 Dec 2026).
 * The domain's mail is Microsoft 365 (public MX/SPF/DKIM/DMARC present); that
 * the mailbox is monitored is the owners' responsibility. Never replace it
 * with an address of another company.
 */
export const contact = {
  /** NEEDS CONFIRMATION — carried over from the previous site. */
  phone: '+49 160 1832917',
  /** NEEDS CONFIRMATION — same number, E.164 without separators. */
  phoneHref: 'tel:+491601832917',
  /** NEEDS CONFIRMATION — is this the business WhatsApp? */
  whatsapp: 'https://wa.me/491601832917',
  /** Official company address (BoLaGio GmbH, confirmed 8 Dec 2026). */
  email: 'info@bolagio-residences.de' as string | null,
  /** Street is known; the house number is deliberately not published pre-booking. */
  street: 'Schulstraße',
  postalCode: '95444',
  responseWindow: {
    de: 'Wir antworten persönlich, meist am selben Tag.',
    en: 'We reply personally, usually the same day.',
  },
} as const;

/**
 * Enquiry submission.
 *
 * This reuses the contact webhook that already existed in the repository —
 * no new backend surface was created for this frontend pass, and no payment
 * provider is contacted from anywhere in the redesigned frontend.
 *
 * NEEDS CONFIRMATION — is this n8n endpoint live and monitored?
 */
export const ENQUIRY_ENDPOINT = 'https://n8n.cogniiq.co/webhook/contact-allinone';

/**
 * Hard guard for this staging implementation.
 *
 * The previous frontend could open a live Stripe or PayPal checkout with no
 * availability source behind it. Payment is disabled at the frontend level
 * until a real availability system exists; the enquiry flow replaces it.
 * The external Stripe / PayPal / n8n payment configuration itself was not
 * touched.
 */
export const PAYMENT_ENABLED = false as const;

/**
 * Languages the interface genuinely supports today. The previous site
 * advertised four; only these two are implemented.
 */
export const SUPPORTED_LOCALES = ['de', 'en'] as const;
