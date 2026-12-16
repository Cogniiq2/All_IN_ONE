/** Atelier domain types. Money is integer cents; currency is always EUR. */

export type Locale = 'de' | 'en';
export interface Localized { de: string; en: string }

export type FormatCode = 'session' | 'after_dark' | 'masterclass' | 'brunch';

export interface FormatView {
  code: FormatCode;
  name: Localized;
  summary: Localized;
  durationMinutes: number;
  defaultPriceCents: number;
  includes: Localized[];
  active: boolean;
}

export interface MediaView {
  url: string;
  alt: Localized;
  isPlaceholder: boolean;
}

/** One published edition as the public site sees it: aggregate seats only. */
export interface PublicEdition {
  id: string;
  slug: string;
  formatCode: FormatCode;
  title: Localized;
  theme: Localized | null;
  description: Localized;
  doorsAt: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  priceCents: number;
  currency: 'EUR';
  vatConfigured: boolean;
  maxPerOrder: number;
  minimumAge: number | null;
  salesOpenAt: string | null;
  salesCloseAt: string | null;
  remaining: number;
  hero: MediaView | null;
  cancelled: boolean;
  people: PersonView[];
}

export interface PersonView {
  role: 'artist' | 'dj' | 'host';
  name: string;
  note: Localized | null;
  link: string | null;
}

export type OrderStatus =
  | 'pending' | 'paid' | 'requires_review' | 'expired' | 'cancelled'
  | 'refund_pending' | 'refunded' | 'partially_refunded';

export interface OrderRow {
  id: string;
  order_number: string;
  edition_id: string;
  quantity: number;
  unit_price_cents: number;
  total_cents: number;
  currency: string;
  vat_rate_bp: number;
  status: OrderStatus;
  review_reason: string | null;
  hold_expires_at: string;
  livemode: boolean;
  first_name: string;
  last_name: string;
  email: string;
  locale: Locale;
  marketing_consent: boolean;
  stripe_session_id: string | null;
  stripe_payment_intent: string | null;
  amount_received_cents: number | null;
  refunded_cents: number;
  paid_at: string | null;
  reminder_sent_at: string | null;
  created_at: string;
}

export interface TicketRow {
  id: string;
  order_id: string;
  edition_id: string;
  seq: number;
  code: string;
  status: 'valid' | 'checked_in' | 'void';
  checked_in_at: string | null;
}

export type ConfirmOutcome =
  | { outcome: 'issued'; order_id: string; order_number: string; tickets: number }
  | { outcome: 'already_issued'; order_id: string; order_number: string }
  | { outcome: 'requires_review'; order_id: string; order_number: string; reason: string }
  | { outcome: 'unknown_order' };

/** Errors the guest may see, by code. Raised by the SQL as `atelier:<code>`. */
export type AtelierErrorCode =
  | 'sales_closed' | 'not_on_sale' | 'edition_not_found' | 'quantity_limit' | 'invalid_quantity'
  | 'capacity' | 'vat_not_configured' | 'price_not_configured' | 'terms_not_configured'
  | 'invalid_input' | 'rate_limited' | 'payment_unavailable' | 'unavailable'
  /** The Turnstile check failed (only where TURNSTILE_SECRET_KEY is set). */
  | 'challenge_failed';

export class AtelierError extends Error {
  constructor(public readonly code: AtelierErrorCode, public readonly remaining?: number) {
    super(`atelier:${code}`);
    this.name = 'AtelierError';
  }
}

/** Maps a Postgres `atelier:<code>[:n]` exception message to a typed error. */
export function fromDatabaseError(message: string | undefined): AtelierError | null {
  const m = /^atelier:([a-z_]+)(?::(\d+))?$/.exec(message ?? '');
  if (!m) return null;
  const known: AtelierErrorCode[] = [
    'not_on_sale', 'edition_not_found', 'quantity_limit', 'invalid_quantity', 'capacity',
    'vat_not_configured', 'price_not_configured',
  ];
  const code = known.includes(m[1] as AtelierErrorCode) ? (m[1] as AtelierErrorCode) : 'unavailable';
  return new AtelierError(code, m[2] !== undefined ? Number(m[2]) : undefined);
}
