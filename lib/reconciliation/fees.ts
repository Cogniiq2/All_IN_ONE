/**
 * Fee postings from the provider's OWN figures (04 §4.7, fixes M-01).
 *
 * Only a fee the provider reported — a Stripe balance transaction's `fee`, a
 * PayPal capture's `seller_receivable_breakdown.paypal_fee` — becomes a
 * posting, and every posting is labelled `basis: 'verified'`. A payment whose
 * fee is not reported yet produces NO posting (the report counts it as
 * "fee pending"); nothing here estimates a fee. Postings are append-only and
 * keyed `fee:<provider>:<sourceRef>`, so a re-run adds nothing.
 */

import type { FeePosting, ProviderPayment } from './types';

const MONEY_MOVED = new Set(['paid', 'partially_refunded', 'refunded']);

export function feePostings(payments: ProviderPayment[]): FeePosting[] {
  const seen = new Set<string>();
  const out: FeePosting[] = [];
  for (const p of payments) {
    if (!p.fee || !MONEY_MOVED.has(p.status)) continue;
    const { amountCents, currency, sourceRef } = p.fee;
    if (!Number.isInteger(amountCents) || amountCents < 0 || !/^[A-Z]{3}$/.test(currency) || !sourceRef) continue;
    const idempotencyKey = `fee:${p.provider}:${sourceRef}`;
    if (seen.has(idempotencyKey)) continue;
    seen.add(idempotencyKey);
    out.push({
      provider: p.provider,
      idempotencyKey,
      sourceRef,
      providerRef: p.providerRef,
      localRef: p.localRef,
      amountCents,
      currency,
      occurredAt: p.createdAt,
      basis: 'verified',
    });
  }
  return out.sort((a, b) => a.idempotencyKey.localeCompare(b.idempotencyKey));
}
