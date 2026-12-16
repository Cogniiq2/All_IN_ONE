/** Shapes of the Atelier screens in BoLaGio Control (shared by lib/atelier/admin.ts and the staging preview). */

export interface AdminEdition {
  id: string;
  slug: string;
  formatCode: string;
  titleDe: string;
  titleEn: string;
  themeDe: string | null;
  themeEn: string | null;
  descriptionDe: string;
  descriptionEn: string;
  doorsAt: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  priceCents: number;
  vatRateBp: number | null;
  maxPerOrder: number;
  minimumAge: number | null;
  status: 'draft' | 'published' | 'cancelled' | 'archived';
  salesOpenAt: string | null;
  salesCloseAt: string | null;
  heroMediaId: string | null;
  publishedAt: string | null;
  updatedAt: string;
}

export interface EditionFigures {
  seatsSold: number;
  seatsHeld: number;
  checkedIn: number;
  ordersPaid: number;
  grossCents: number;
  refundedCents: number;
  netCents: number;
  vatContainedCents: number;
  requiresReview: number;
  refundsInFlight: number;
}

export interface AdminPerson { id: string; role: 'artist' | 'dj' | 'host'; name: string; noteDe: string | null; noteEn: string | null; link: string | null; confirmed: boolean; sort: number }
export interface AdminOrder {
  id: string; orderNumber: string; status: string; quantity: number; totalCents: number; amountReceivedCents: number | null; refundedCents: number;
  firstName: string; lastName: string; email: string; locale: string; marketingConsent: boolean; paidAt: string | null; createdAt: string;
  holdExpiresAt: string; reviewReason: string | null; livemode: boolean; tickets: { total: number; checkedIn: number; void: number };
  refunds: Array<{ id: string; status: string; amountCents: number; stripeRefundId: string | null; requestedBy: string | null; createdAt: string }>;
}
export interface AdminMedia { id: string; url: string; altDe: string; altEn: string; credit: string | null; isPlaceholder: boolean; consentConfirmed: boolean }
export interface AuditRow { at: string; actor: string; action: string; detail: Record<string, unknown> }
