/**
 * Atelier helpers for the Playwright suite. The Atelier has its own database
 * (atelier_stack), its own Stripe simulator (its own account) and a
 * Resend-shaped mail simulator; nothing here touches the accommodation side.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { E2E } from '../global-setup';

interface AtelierState {
  app: string;
  atelierStripe: string;
  atelierWebhookSecret: string;
  mail: string;
  atelierCronSecret: string;
  atelierDatabaseUrl: string;
  databaseUrl: string;
}

let cached: AtelierState | null = null;
export function atelierState(): AtelierState {
  if (!cached) cached = JSON.parse(readFileSync(E2E.stateFile, 'utf8')) as AtelierState;
  return cached;
}

export function asql(query: string): string {
  return execFileSync('psql', [atelierState().atelierDatabaseUrl, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', query], { encoding: 'utf8' }).trim();
}

export const EDITION = 'atelier-session-e2e';

/**
 * A clean Atelier database with one published edition. The price and the
 * 19 % VAT here are TEST FIXTURES, not a statement of the real rate — the
 * Steuerberater sets that (docs/atelier/operations.md).
 */
export function resetAtelier(over: { capacity?: number; maxPerOrder?: number; edition?: boolean } = {}): void {
  asql(`truncate atelier.checkins, atelier.refunds, atelier.tickets, atelier.email_outbox, atelier.stripe_events,
        atelier.waitlist, atelier.private_enquiries, atelier.audit_log, atelier.orders, atelier.edition_people,
        atelier.editions cascade`);
  // Fixture terms: a real site page stands in for the Atelier ticket conditions.
  asql(`insert into atelier.settings(key, value) values ('sales.terms_version', '"e2e-terms-1"'), ('sales.terms_url', '"/agb"')
        on conflict (key) do update set value = excluded.value`);
  asql(`truncate atelier.media cascade`);
  if (over.edition === false) return;
  asql(`insert into atelier.editions (slug, format_code, title_de, title_en, theme_de, theme_en, description_de, description_en,
          doors_at, starts_at, ends_at, capacity, price_cents, vat_rate_bp, max_per_order, status, published_at)
        values ('${EDITION}', 'session', 'Atelier Session (Test)', 'Atelier Session (test)', 'Testabend', 'Test evening',
          'Ein Testabend für die automatisierte Prüfung.', 'A test evening for automated checks.',
          date_trunc('day', now()) + interval '10 days 18 hours 30 minutes',
          date_trunc('day', now()) + interval '10 days 19 hours',
          date_trunc('day', now()) + interval '10 days 22 hours',
          ${over.capacity ?? 20}, 5900, 1900, ${over.maxPerOrder ?? 6}, 'published', now())`);
}

export interface OrderRow {
  order_number: string;
  status: string;
  quantity: number;
  total_cents: number;
  stripe_session_id: string | null;
  stripe_payment_intent: string | null;
}

export function latestOrder(): OrderRow | null {
  const raw = asql(`select row_to_json(t) from (select order_number, status, quantity, total_cents, stripe_session_id, stripe_payment_intent
                    from atelier.orders order by created_at desc limit 1) t`);
  return raw ? (JSON.parse(raw) as OrderRow) : null;
}

export async function waitFor<T>(read: () => T | null | undefined, ok: (v: T) => boolean, ms = 15_000): Promise<T> {
  const until = Date.now() + ms;
  let last: T | null | undefined = null;
  while (Date.now() < until) {
    last = read();
    if (last != null && ok(last)) return last;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timed out; last: ${JSON.stringify(last)}`);
}

export const mail = {
  reset: () => fetch(`${atelierState().mail}/__sim/reset`, { method: 'POST' }),
  messages: async () => (await (await fetch(`${atelierState().mail}/__sim/messages`)).json()) as {
    to: string[]; subject: string; html: string; text: string; attachments?: { filename: string; content_id: string; content_type: string }[];
  }[],
};

export const atelierStripe = {
  reset: async () => {
    const s = atelierState();
    await fetch(`${s.atelierStripe}/__sim/reset`, { method: 'POST' });
    await fetch(`${s.atelierStripe}/__sim/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ webhookTarget: `${s.app}/api/atelier/webhooks/stripe`, webhookSecret: s.atelierWebhookSecret, autoWebhook: 'immediate' }),
    });
  },
  state: async () => (await fetch(`${atelierState().atelierStripe}/__sim/state`)).json(),
  control: (path: string, body: unknown) =>
    fetch(`${atelierState().atelierStripe}/__sim/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json()),
};

export async function runOutbox(): Promise<{ sent: number; deferred: number; failed: number; expired: number }> {
  const s = atelierState();
  const r = await fetch(`${s.app}/api/atelier/cron/outbox`, { method: 'POST', headers: { authorization: `Bearer ${s.atelierCronSecret}` } });
  if (!r.ok) throw new Error(`outbox cron ${r.status}`);
  return r.json();
}

let buyerIp = 0;
/** A guest buys through the real checkout route and pays on the simulated hosted page. */
export async function buyViaCheckout(edition: string, quantity: number, guest = { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' }): Promise<string> {
  const s = atelierState();
  buyerIp += 1;
  const r = await fetch(`${s.app}/api/atelier/checkout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': `10.88.0.${buyerIp}` },
    body: JSON.stringify({ edition, quantity, ...guest, locale: 'de', acceptTerms: true }),
  });
  const body = await r.json();
  if (r.status !== 200) throw new Error(`checkout ${r.status} ${JSON.stringify(body)}`);
  const sessionId = String(body.url).split('/').pop();
  const number = asql(`select order_number from atelier.orders where stripe_session_id = '${sessionId}'`);
  const pay = await fetch(`${body.url}/pay`, { method: 'POST', redirect: 'manual' });
  if (pay.status !== 303) throw new Error(`pay ${pay.status}`);
  await waitFor(() => asql(`select status from atelier.orders where order_number = '${number}'`), (v) => v === 'paid');
  return number;
}

/** "YYYY-MM-DDTHH:mm" in Bayreuth, `days` from today. */
export function berlinLocal(days: number, time: string): string {
  const d = new Date(Date.now() + days * 86_400_000);
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return `${ymd}T${time}`;
}
