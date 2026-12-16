/**
 * ══════════════════════════════════════════════════════════════════════════
 * Thin, READ-ONLY fetchers and the run that ties them to the pure checks.
 *
 * The run takes its fetchers as arguments: a test passes fixtures, the
 * preview passes fixtures, production passes the Stripe/PayPal readers once
 * their keys and the ledger readers exist. Nothing in this file writes —
 * the caller turns findings into incidents (lib/ops/incidents.ts) and fee
 * postings into finance commands, each with its own idempotency key.
 *
 * Status: the scheduler's `recon.recent` / `recon.daily` jobs stay "awaiting
 * infrastructure" (lib/ops/jobs.ts) until a restricted Stripe key per account
 * (read: Checkout Sessions, PaymentIntents, Balance Transactions), PayPal
 * reporting access, and the ledger readers for the new tables are in place.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { reconcile } from './checks';
import { berlinDate, berlinMidnight } from '@/lib/ops/digest';
import {
  fromStripeCheckoutSession,
  fromStripePaymentIntent,
  type StripeCheckoutSession,
  type StripePaymentIntent,
} from './providers';
import type { LocalPayment, Provider, ProviderPayment, ReconciliationReport, ReconciliationWindow } from './types';

/* ── Windows ──────────────────────────────────────────────────────────── */

export const RECENT_WINDOW_MS = 2 * 60 * 60_000;

/** `recent`: the last two hours (every 15 min). `daily`: the previous Berlin calendar day (03:00). */
export function reconciliationWindow(kind: 'recent' | 'daily', now: Date): ReconciliationWindow {
  if (kind === 'recent') {
    const to = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
    return { kind, key: `recent:${to.toISOString()}`, from: new Date(to.getTime() - RECENT_WINDOW_MS).toISOString(), to: to.toISOString() };
  }
  const today = berlinDate(now);
  const end = berlinMidnight(today);
  // Noon of the previous day is always inside it, DST or not.
  const yesterday = berlinDate(new Date(end.getTime() - 12 * 60 * 60_000));
  return { kind, key: `daily:${yesterday}`, from: berlinMidnight(yesterday).toISOString(), to: end.toISOString() };
}

/* ── Fetcher contracts ────────────────────────────────────────────────── */

export interface ProviderReader {
  provider: Provider;
  /** Payments created in the window. */
  list(window: ReconciliationWindow): Promise<ProviderPayment[]>;
  /** Payments by provider reference (for local rows paid in the window but created earlier). */
  retrieve(refs: string[]): Promise<ProviderPayment[]>;
}

export interface LedgerReader {
  /** Local rows of this provider paid (or refunded) in the window. */
  paidIn(provider: Provider, window: ReconciliationWindow): Promise<LocalPayment[]>;
}

export async function runReconciliation(args: {
  provider: ProviderReader;
  ledger: LedgerReader;
  window: ReconciliationWindow;
}): Promise<ReconciliationReport> {
  const [listed, local] = await Promise.all([args.provider.list(args.window), args.ledger.paidIn(args.provider.provider, args.window)]);
  const known = new Set(listed.map((p) => p.providerRef));
  const missing = Array.from(new Set(local.map((l) => l.providerRef).filter((r): r is string => Boolean(r) && !known.has(r as string))));
  const retrieved = missing.length ? await args.provider.retrieve(missing) : [];
  return reconcile({ provider: args.provider.provider, window: args.window, providerPayments: [...listed, ...retrieved], localPayments: local });
}

/* ── Stripe (REST, GET only) ──────────────────────────────────────────── */

type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class ReconciliationFetchError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ReconciliationFetchError';
  }
}

const STRIPE_API = 'https://api.stripe.com/v1';
const MAX_PAGES = 20;

/**
 * A Stripe reader over the REST API with GET requests only. `secretKey` should
 * be a RESTRICTED key with read access (A-18 refuses a full live key for the
 * Atelier). The key is sent as the Authorization header and never logged; an
 * error carries the HTTP status only.
 */
export function stripeReader(opts: { account: 'residences' | 'atelier'; secretKey: string; fetchImpl?: FetchLike; apiVersion?: string }): ProviderReader {
  const doFetch: FetchLike = opts.fetchImpl ?? ((input, init) => fetch(input, init as RequestInit));
  const headers: Record<string, string> = { authorization: `Bearer ${opts.secretKey}` };
  if (opts.apiVersion) headers['stripe-version'] = opts.apiVersion;
  const atelier = opts.account === 'atelier';
  const resource = atelier ? 'checkout/sessions' : 'payment_intents';
  const expand = atelier ? ['data.payment_intent.latest_charge.balance_transaction'] : ['data.latest_charge.balance_transaction'];
  const map = (o: unknown) => (atelier ? fromStripeCheckoutSession(o as StripeCheckoutSession) : fromStripePaymentIntent(o as StripePaymentIntent));

  async function get(path: string): Promise<Record<string, unknown>> {
    const response = await doFetch(`${STRIPE_API}/${path}`, { method: 'GET', headers });
    if (!response.ok) throw new ReconciliationFetchError(`STRIPE_HTTP_${response.status}`);
    return (await response.json()) as Record<string, unknown>;
  }

  return {
    provider: atelier ? 'stripe_atelier' : 'stripe_residences',
    async list(window) {
      const out: ProviderPayment[] = [];
      let after: string | null = null;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const q = new URLSearchParams();
        q.set('limit', '100');
        q.set('created[gte]', String(Math.floor(Date.parse(window.from) / 1000)));
        q.set('created[lt]', String(Math.floor(Date.parse(window.to) / 1000)));
        for (const e of expand) q.append('expand[]', e);
        if (after) q.set('starting_after', after);
        const body = await get(`${resource}?${q.toString()}`);
        const data = Array.isArray(body.data) ? (body.data as Array<{ id: string }>) : [];
        out.push(...data.map(map));
        if (body.has_more !== true || data.length === 0) return out;
        after = data[data.length - 1].id;
      }
      throw new ReconciliationFetchError('STRIPE_TOO_MANY_PAGES');
    },
    async retrieve(refs) {
      const out: ProviderPayment[] = [];
      const single = atelier ? 'payment_intent.latest_charge.balance_transaction' : 'latest_charge.balance_transaction';
      for (const ref of refs) {
        if (!/^(cs|pi)_[A-Za-z0-9_]+$/.test(ref)) continue;
        out.push(map(await get(`${resource}/${encodeURIComponent(ref)}?expand[]=${encodeURIComponent(single)}`)));
      }
      return out;
    },
  };
}

/* ── Fixture readers (tests and preview) ──────────────────────────────── */

export function fixtureProviderReader(provider: Provider, payments: ProviderPayment[]): ProviderReader {
  return {
    provider,
    async list(window) {
      return payments.filter((p) => p.provider === provider && p.createdAt >= window.from && p.createdAt < window.to);
    },
    async retrieve(refs) {
      return payments.filter((p) => p.provider === provider && refs.includes(p.providerRef));
    },
  };
}

export function fixtureLedgerReader(rows: LocalPayment[]): LedgerReader {
  return {
    async paidIn(provider, window) {
      return rows.filter((r) => r.provider === provider && r.paidAt !== null && r.paidAt >= window.from && r.paidAt < window.to);
    },
  };
}
