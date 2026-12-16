/**
 * ══════════════════════════════════════════════════════════════════════════
 * ENQUIRIES — the inbox and the timeline, as pure functions.
 *
 * Over `bolagio_enquiries` / `bolagio_enquiry_notes` (migration
 * 20261217120000). States `new → in_progress → offer_sent → won | lost |
 * spam` (04 §4.6.2); `lost` needs a reason code; `follow_up_at` is the
 * deadline, and an open enquiry past it is OVERDUE.
 *
 * The timeline merges four records, each shown for what it is:
 *   - the enquiry row itself (received),
 *   - the mail ledger rows for its reference (with delivery state),
 *   - the append-only notes,
 *   - the operator audit log for it (status, owner, follow-up changes),
 *   - operational events for its reference (system side: SLA, deliveries).
 * Nothing is inferred; a record that could not be read is absent and the
 * screen says so.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { deliveryStatePresentation, kindLabel, type MailDto } from '@/lib/admin/communications';

export const ENQUIRY_STATUSES = ['new', 'in_progress', 'offer_sent', 'won', 'lost', 'spam'] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];
export const OPEN_ENQUIRY_STATUSES: readonly EnquiryStatus[] = ['new', 'in_progress', 'offer_sent'];

export const ENQUIRY_DIVISIONS = ['residences', 'galerie'] as const;
export type EnquiryDivision = (typeof ENQUIRY_DIVISIONS)[number];

export const LOST_REASONS = ['price', 'date', 'no_answer', 'other'] as const;
export type LostReason = (typeof LOST_REASONS)[number];

export const ENQUIRY_REFERENCE = /^ENQ-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

export function isEnquiryReference(value: unknown): value is string {
  return typeof value === 'string' && ENQUIRY_REFERENCE.test(value);
}

export function isEnquiryStatus(value: unknown): value is EnquiryStatus {
  return typeof value === 'string' && (ENQUIRY_STATUSES as readonly string[]).includes(value);
}

export const STATUS_LABEL: Readonly<Record<EnquiryStatus, string>> = {
  new: 'New',
  in_progress: 'In progress',
  offer_sent: 'Offer sent',
  won: 'Won',
  lost: 'Lost',
  spam: 'Spam',
};

export const STATUS_TONE: Readonly<Record<EnquiryStatus, string>> = {
  new: 'progress',
  in_progress: 'caution',
  offer_sent: 'neutral',
  won: 'positive',
  lost: 'muted',
  spam: 'muted',
};

export const DIVISION_LABEL: Readonly<Record<EnquiryDivision, string>> = {
  residences: 'Residences',
  galerie: 'Galerie 26',
};

export const LOST_REASON_LABEL: Readonly<Record<LostReason, string>> = {
  price: 'Price',
  date: 'Dates',
  no_answer: 'No answer',
  other: 'Other',
};

/** The row as the table stores it (explicit column list in the data layer). */
export interface EnquiryRow {
  id: string;
  reference: string;
  division: string;
  kind: string;
  status: string;
  received_at: string;
  locale: string;
  name: string;
  email: string;
  phone: string | null;
  details: Record<string, unknown> | null;
  summary: string;
  artwork_slug: string | null;
  owner_operator: string | null;
  follow_up_at: string | null;
  outcome_ref: string | null;
  lost_reason: string | null;
  correlation_id: string;
  updated_at: string;
}

export interface EnquiryNoteRow {
  id: string;
  enquiry_id: string;
  author: string;
  body: string;
  created_at: string;
}

/** An operator audit row about one enquiry (`target_type = 'enquiry'`). */
export interface EnquiryAuditRow {
  id: string;
  action: string;
  outcome: string;
  operator_email: string | null;
  detail: Record<string, unknown> | null;
  created_at: string;
}

/** A system event about one enquiry (`bolagio_ops_events.subject_ref`). */
export interface EnquiryOpsEventRow {
  id: string;
  event_type: string;
  origin: string;
  status: string;
  occurred_at: string;
  error_code: string | null;
}

export interface EnquiryListItem {
  reference: string;
  division: EnquiryDivision | null;
  kind: string;
  status: EnquiryStatus | null;
  /** The raw value when it is not one this file knows (shown verbatim, neutral). */
  rawStatus: string;
  receivedAt: string;
  /** Lists carry a short label, not the full name: surname-ish + initial. */
  nameLabel: string;
  summary: string;
  owner: string | null;
  followUpAt: string | null;
  overdue: boolean;
  lostReason: LostReason | null;
}

export interface EnquiryDetail extends EnquiryListItem {
  name: string;
  email: string;
  phone: string | null;
  locale: string;
  details: Array<[string, string]>;
  artworkSlug: string | null;
  outcomeRef: string | null;
  correlationId: string;
  updatedAt: string;
}

export function isOpen(status: string): boolean {
  return (OPEN_ENQUIRY_STATUSES as readonly string[]).includes(status);
}

/** Past its follow-up date and still open. An enquiry without a follow-up date is never overdue. */
export function isOverdue(row: Pick<EnquiryRow, 'status' | 'follow_up_at'>, now: Date): boolean {
  if (!isOpen(row.status) || !row.follow_up_at) return false;
  const t = Date.parse(row.follow_up_at);
  return !Number.isNaN(t) && t < now.getTime();
}

/** "Clara Beispiel" → "Beispiel, C." — enough to recognise, not a full name in a list. */
export function nameLabel(name: string): string {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0].slice(0, 40);
  const last = parts[parts.length - 1];
  return `${last.slice(0, 40)}, ${parts[0][0].toUpperCase()}.`;
}

function division(value: string): EnquiryDivision | null {
  return (ENQUIRY_DIVISIONS as readonly string[]).includes(value) ? (value as EnquiryDivision) : null;
}

export function toEnquiryListItem(row: EnquiryRow, now: Date): EnquiryListItem {
  return {
    reference: row.reference,
    division: division(row.division),
    kind: row.kind,
    status: isEnquiryStatus(row.status) ? row.status : null,
    rawStatus: row.status,
    receivedAt: row.received_at,
    nameLabel: nameLabel(row.name),
    summary: String(row.summary ?? '').replace(/[\r\n]+/g, ' ').slice(0, 300),
    owner: row.owner_operator,
    followUpAt: row.follow_up_at,
    overdue: isOverdue(row, now),
    lostReason: (LOST_REASONS as readonly string[]).includes(row.lost_reason ?? '') ? (row.lost_reason as LostReason) : null,
  };
}

const DETAIL_LABEL: Readonly<Record<string, string>> = {
  arrival: 'Arrival',
  departure: 'Departure',
  nights: 'Nights',
  guests: 'Guests',
  adults: 'Adults',
  children: 'Children',
  residence: 'Residence',
  company: 'Company',
  interest: 'Interest',
  partyType: 'Party',
  desiredStart: 'Desired start',
  expectedDuration: 'Duration',
  request: 'Request',
  timing: 'Timing',
  intent: 'Intent',
  artwork: 'Artwork',
  message: 'Message',
  preferredPayment: 'Preferred payment',
  bedroomPackage: 'Bedrooms',
  groupSize: 'Group size',
};

/** `details` (normalised form fields) → readable pairs. Objects are flattened one level; nothing is rendered as HTML. */
export function detailPairs(details: Record<string, unknown> | null | undefined): Array<[string, string]> {
  if (!details || typeof details !== 'object') return [];
  const out: Array<[string, string]> = [];
  const put = (key: string, value: unknown) => {
    if (value === null || value === undefined || value === '') return;
    const label = DETAIL_LABEL[key] ?? key.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
    const text = typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : Array.isArray(value) ? value.map(String).join(', ') : null;
    if (text !== null) out.push([label, text.slice(0, 2000)]);
  };
  for (const [key, value] of Object.entries(details)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) put(k, v);
    } else put(key, value);
  }
  return out.slice(0, 40);
}

export function toEnquiryDetail(row: EnquiryRow, now: Date): EnquiryDetail {
  return {
    ...toEnquiryListItem(row, now),
    name: row.name,
    email: row.email,
    phone: row.phone,
    locale: row.locale,
    details: detailPairs(row.details),
    artworkSlug: row.artwork_slug,
    outcomeRef: row.outcome_ref,
    correlationId: row.correlation_id,
    updatedAt: row.updated_at,
  };
}

/* ── Filters ──────────────────────────────────────────────────────────── */

export interface EnquiryFilter {
  division: EnquiryDivision | null;
  /** `open` (default) = new + in progress + offer sent; `all`; or one status. */
  status: EnquiryStatus | 'open' | 'all';
  /** An owner name, `me`, `unassigned`, or null for anyone. */
  owner: string | null;
  overdue: boolean;
}

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export function parseEnquiryFilter(params: Params): EnquiryFilter {
  const d = first(params.division);
  const s = first(params.status);
  const o = first(params.owner).trim().slice(0, 200);
  return {
    division: (ENQUIRY_DIVISIONS as readonly string[]).includes(d) ? (d as EnquiryDivision) : null,
    status: s === 'all' ? 'all' : isEnquiryStatus(s) ? s : 'open',
    owner: o || null,
    overdue: first(params.overdue) === '1',
  };
}

export function filterQuery(filter: EnquiryFilter, change: Partial<EnquiryFilter> = {}): string {
  const f = { ...filter, ...change };
  const q = new URLSearchParams();
  if (f.division) q.set('division', f.division);
  if (f.status !== 'open') q.set('status', f.status);
  if (f.owner) q.set('owner', f.owner);
  if (f.overdue) q.set('overdue', '1');
  const s = q.toString();
  return s ? `?${s}` : '';
}

export function applyEnquiryFilter(items: EnquiryListItem[], filter: EnquiryFilter, me: string | null): EnquiryListItem[] {
  return items.filter((e) => {
    if (filter.division && e.division !== filter.division) return false;
    if (filter.status === 'open' && !isOpen(e.rawStatus)) return false;
    if (filter.status !== 'open' && filter.status !== 'all' && e.rawStatus !== filter.status) return false;
    if (filter.owner === 'unassigned' && e.owner) return false;
    if (filter.owner === 'me' && (!me || e.owner?.toLowerCase() !== me.toLowerCase())) return false;
    if (filter.owner && filter.owner !== 'me' && filter.owner !== 'unassigned' && e.owner?.toLowerCase() !== filter.owner.toLowerCase()) return false;
    if (filter.overdue && !e.overdue) return false;
    return true;
  });
}

/** Overdue first (oldest deadline first), then newest received. */
export function sortInbox(items: EnquiryListItem[]): EnquiryListItem[] {
  return items.slice().sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    if (a.overdue && b.overdue) return (a.followUpAt ?? '').localeCompare(b.followUpAt ?? '');
    return b.receivedAt.localeCompare(a.receivedAt);
  });
}

export interface InboxCounts {
  open: number;
  overdue: number;
  unassigned: number;
  byDivision: Record<EnquiryDivision, number>;
}

export function inboxCounts(items: EnquiryListItem[]): InboxCounts {
  const open = items.filter((e) => isOpen(e.rawStatus));
  return {
    open: open.length,
    overdue: open.filter((e) => e.overdue).length,
    unassigned: open.filter((e) => !e.owner).length,
    byDivision: {
      residences: open.filter((e) => e.division === 'residences').length,
      galerie: open.filter((e) => e.division === 'galerie').length,
    },
  };
}

/* ── Timeline ─────────────────────────────────────────────────────────── */

export interface TimelineEntry {
  at: string;
  /** Who or what: app, mail, operator e-mail, cron, n8n. */
  actor: string;
  title: string;
  detail?: string;
  tone: 'positive' | 'progress' | 'caution' | 'critical' | 'neutral' | 'muted';
  kind: 'received' | 'mail' | 'note' | 'change' | 'event';
}

const AUDIT_TITLE: Readonly<Record<string, string>> = {
  'enquiry.status': 'Status changed',
  'enquiry.assign': 'Owner changed',
  'enquiry.follow_up': 'Follow-up date changed',
  'enquiry.note': 'Note added',
};

function auditDetail(action: string, detail: Record<string, unknown> | null): string | undefined {
  if (!detail) return undefined;
  const s = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
  switch (action) {
    case 'enquiry.status': {
      const to = s(detail.to);
      const label = isEnquiryStatus(to) ? STATUS_LABEL[to] : to;
      const from = isEnquiryStatus(detail.from) ? STATUS_LABEL[detail.from] : s(detail.from);
      const reason = detail.lost_reason ? ` · reason: ${LOST_REASON_LABEL[detail.lost_reason as LostReason] ?? s(detail.lost_reason)}` : '';
      const outcome = detail.outcome_ref ? ` · outcome ${s(detail.outcome_ref)}` : '';
      return `${from} → ${label}${reason}${outcome}`;
    }
    case 'enquiry.assign':
      return `${s(detail.from)} → ${s(detail.to)}`;
    case 'enquiry.follow_up':
      return `${s(detail.from)} → ${s(detail.to)}`;
    default:
      return undefined;
  }
}

export function enquiryTimeline(input: {
  enquiry: Pick<EnquiryDetail, 'receivedAt' | 'kind' | 'division' | 'locale'>;
  mails: MailDto[] | null;
  notes: EnquiryNoteRow[] | null;
  audit: EnquiryAuditRow[] | null;
  events: EnquiryOpsEventRow[] | null;
}): TimelineEntry[] {
  const out: TimelineEntry[] = [
    {
      at: input.enquiry.receivedAt,
      actor: 'website',
      title: 'Enquiry received and stored',
      detail: `${input.enquiry.division ? DIVISION_LABEL[input.enquiry.division] : 'Unknown division'} · ${input.enquiry.kind} · ${input.enquiry.locale.toUpperCase()}`,
      tone: 'positive',
      kind: 'received',
    },
  ];
  for (const m of input.mails ?? []) {
    const p = deliveryStatePresentation(m.state, m.status);
    out.push({
      at: m.createdAt,
      actor: 'mail',
      title: `${kindLabel(m.kind)} — ${p.label.toLowerCase()}`,
      detail: [
        m.destinationMasked ? `to ${m.destinationMasked}` : m.kind.endsWith('notify') ? 'to the team' : null,
        m.stateSource === 'derived' ? 'state from send status (delivery not tracked yet)' : null,
        m.deliveredAt ? `delivered ${m.deliveredAt.slice(0, 16).replace('T', ' ')} UTC` : null,
        m.attempts > 1 ? `${m.attempts} attempts` : null,
        m.lastError,
      ]
        .filter(Boolean)
        .join(' · '),
      tone: p.tone,
      kind: 'mail',
    });
  }
  for (const n of input.notes ?? []) {
    out.push({ at: n.created_at, actor: n.author, title: 'Note', detail: n.body, tone: 'neutral', kind: 'note' });
  }
  for (const a of input.audit ?? []) {
    if (a.outcome !== 'ok') continue;
    if (a.action === 'enquiry.note') continue; // the note itself is on the timeline
    out.push({ at: a.created_at, actor: a.operator_email ?? 'operator', title: AUDIT_TITLE[a.action] ?? a.action, detail: auditDetail(a.action, a.detail), tone: 'progress', kind: 'change' });
  }
  for (const e of input.events ?? []) {
    if (e.origin === 'operator') continue; // operator changes come from the audit log, once
    out.push({
      at: e.occurred_at,
      actor: e.origin,
      title: e.event_type,
      detail: e.error_code ?? undefined,
      tone: e.status === 'failed' || e.status === 'dead' ? 'critical' : e.status === 'retrying' || e.status === 'pending' ? 'caution' : 'neutral',
      kind: 'event',
    });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/* ── Commands: input validation (pure; the action adds auth + audit) ──── */

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; detail: string };

const OUTCOME_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

export function validateStatusChange(input: { status: unknown; lostReason?: unknown; outcomeRef?: unknown; current: string }): ValidationResult<{ status: EnquiryStatus; lostReason: LostReason | null; outcomeRef: string | null }> {
  if (!isEnquiryStatus(input.status)) return { ok: false, detail: 'Unknown status.' };
  if (input.status === input.current) return { ok: false, detail: 'The enquiry already has this status.' };
  let lostReason: LostReason | null = null;
  if (input.status === 'lost') {
    if (typeof input.lostReason !== 'string' || !(LOST_REASONS as readonly string[]).includes(input.lostReason)) return { ok: false, detail: 'A lost enquiry needs a reason: price, dates, no answer or other.' };
    lostReason = input.lostReason as LostReason;
  }
  let outcomeRef: string | null = null;
  const ref = typeof input.outcomeRef === 'string' ? input.outcomeRef.trim() : '';
  if (ref) {
    if (input.status !== 'won') return { ok: false, detail: 'An outcome reference belongs to a won enquiry.' };
    if (!OUTCOME_REF.test(ref)) return { ok: false, detail: 'The outcome reference may contain letters, digits and - _ . : / only.' };
    outcomeRef = ref;
  }
  return { ok: true, value: { status: input.status, lostReason, outcomeRef } };
}

export function validateOwner(value: unknown): ValidationResult<string | null> {
  const owner = typeof value === 'string' ? value.trim() : '';
  if (!owner) return { ok: true, value: null };
  if (owner.length > 200 || /[\r\n<>]/.test(owner)) return { ok: false, detail: 'The owner must be a name or an e-mail address (up to 200 characters).' };
  return { ok: true, value: owner };
}

export function validateNote(value: unknown): ValidationResult<string> {
  const body = typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '';
  if (body.length < 2) return { ok: false, detail: 'The note is empty.' };
  if (body.length > 4000) return { ok: false, detail: 'The note is longer than 4000 characters.' };
  return { ok: true, value: body };
}

/**
 * A follow-up date from a `datetime-local` value, read as Europe/Berlin wall
 * time. Empty clears it. `berlinToIso` is injected so this stays pure.
 */
export function validateFollowUp(value: unknown, berlinToIso: (local: string) => string | null): ValidationResult<string | null> {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return { ok: true, value: null };
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return { ok: false, detail: 'Use a date and time.' };
  const iso = berlinToIso(raw);
  if (!iso) return { ok: false, detail: 'That date is not valid.' };
  return { ok: true, value: iso };
}

/* ── Europe/Berlin wall time ↔ instant (for the follow-up field) ──────── */

const BERLIN_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function berlinParts(at: Date): { y: number; mo: number; d: number; h: number; mi: number } {
  const p = Object.fromEntries(BERLIN_PARTS.formatToParts(at).map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute) };
}

/** Offset of Berlin wall time from UTC at `at`, in ms (3_600_000 in winter, 7_200_000 in summer). */
function berlinOffsetMs(at: Date): number {
  const p = berlinParts(at);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - Math.floor(at.getTime() / 60_000) * 60_000;
}

/**
 * `2027-01-05T14:30` read as Berlin wall time → ISO instant. Null for a value
 * that is not a real calendar date. A time inside the spring-forward gap
 * resolves to the instant one hour later, as a wall clock would.
 */
export function berlinLocalToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  const check = new Date(naive);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  let at = naive - berlinOffsetMs(new Date(naive));
  at = naive - berlinOffsetMs(new Date(at));
  return new Date(at).toISOString();
}

/** ISO instant → `YYYY-MM-DDTHH:mm` in Berlin wall time (the `datetime-local` value). */
export function isoToBerlinLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const p = berlinParts(new Date(t));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${p.y}-${two(p.mo)}-${two(p.d)}T${two(p.h)}:${two(p.mi)}`;
}
