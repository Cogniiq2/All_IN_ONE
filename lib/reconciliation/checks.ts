/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE RECONCILIATION CHECKS — pure comparison, no I/O.
 *
 * 04 §4.7. Given the provider's payments and our ledger's payments for one
 * provider and one window, report every difference with its priority:
 *
 *   money_without_order        provider paid, no local row            P0
 *   order_without_payment      local paid, provider has no payment    P0
 *   tickets_missing            paid order with fewer tickets          P0
 *   amount_mismatch            amount or currency differs             P1
 *   tickets_excess             paid order with more tickets           P1
 *   duplicate_fulfilment       two paid rows on one provider object   P1
 *   refund_mismatch            provider refunded ≠ local refunded     P1
 *   ticket_valid_after_refund  full refund, a ticket still valid      P1
 *   missing_reference          paid row without a provider reference  P1
 *   missing_document           paid, no accounting document           P2
 *
 * The caller supplies, for `order_without_payment`, every local paid row's
 * provider object (fetched by id, not by window) — otherwise a payment made
 * just before the window would read as missing. A local row whose provider
 * object was not supplied is therefore compared only on what is present.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { Condition } from '@/lib/ops/incidents';
import { feePostings } from './fees';
import {
  DIVISION_BY_PROVIDER,
  type Finding,
  type LocalPayment,
  type Provider,
  type ProviderPayment,
  type ReconciliationReport,
  type ReconciliationWindow,
} from './types';

const MONEY_MOVED = new Set(['paid', 'partially_refunded', 'refunded']);
const LOCAL_PAID = new Set(['paid', 'partially_refunded', 'refunded', 'requires_review']);

function euros(cents: number, currency: string): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')} ${currency}`;
}

/** A reference is only ever an identifier: anything else is withheld from findings. */
function safeRef(ref: string | null | undefined): string {
  const r = String(ref ?? '').trim();
  return /^[A-Za-z0-9_.:-]{1,120}$/.test(r) && !r.includes('@') ? r : '(withheld)';
}

export interface ReconcileInput {
  provider: Provider;
  window: ReconciliationWindow;
  /** Provider payments in the window, plus those retrieved by id for the local rows. */
  providerPayments: ProviderPayment[];
  /** Local paid rows in the window. */
  localPayments: LocalPayment[];
}

export function reconcile(input: ReconcileInput): ReconciliationReport {
  const { provider, window } = input;
  const ours = input.providerPayments.filter((p) => p.provider === provider);
  const local = input.localPayments.filter((l) => l.provider === provider);
  const findings: Finding[] = [];
  const add = (f: Omit<Finding, 'provider' | 'ref'> & { ref: string | null | undefined }) => findings.push({ ...f, provider, ref: safeRef(f.ref) });

  // Index both sides. A provider object reported twice (window list + retrieve) is one object.
  const byProviderRef = new Map<string, ProviderPayment>();
  for (const p of ours) byProviderRef.set(p.providerRef, p);
  const localByProviderRef = new Map<string, LocalPayment[]>();
  const localByRef = new Map<string, LocalPayment>();
  for (const l of local) {
    localByRef.set(l.localRef, l);
    if (l.providerRef) localByProviderRef.set(l.providerRef, [...(localByProviderRef.get(l.providerRef) ?? []), l]);
  }

  // Provider side: money with no order.
  byProviderRef.forEach((p) => {
    if (!MONEY_MOVED.has(p.status)) return;
    const matched = localByProviderRef.get(p.providerRef) ?? (p.localRef && localByRef.get(p.localRef) ? [localByRef.get(p.localRef)!] : []);
    if (matched.length === 0) {
      add({
        check: 'money_without_order',
        priority: 'P0',
        ref: p.providerRef,
        title: 'Money without an order',
        detail: `${euros(p.amountCents, p.currency)} paid at the provider; no ${p.localRef ? 'matching ' : ''}order or booking in the ledger`,
      });
    }
  });

  // Local side.
  for (const l of local) {
    if (!LOCAL_PAID.has(l.status)) continue;

    if (!l.providerRef) {
      add({ check: 'missing_reference', priority: 'P1', ref: l.localRef, title: 'Paid row without a payment reference', detail: `${l.kind} recorded as ${l.status} with no provider reference` });
      continue;
    }

    const rows = localByProviderRef.get(l.providerRef) ?? [];
    if (rows.length > 1 && rows[0] === l) {
      add({ check: 'duplicate_fulfilment', priority: 'P1', ref: l.providerRef, title: 'One payment fulfilled twice', detail: `${rows.length} paid ${l.kind}s carry the same provider reference` });
    }

    const p = byProviderRef.get(l.providerRef);
    if (!p || !MONEY_MOVED.has(p.status)) {
      // Only a provider object we actually hold can prove "not paid"; absence of a fetch proves nothing.
      if (p) add({ check: 'order_without_payment', priority: 'P0', ref: l.localRef, title: 'Paid in the ledger, not at the provider', detail: `provider status ${p.status}` });
      continue;
    }

    if (p.amountCents !== l.amountCents || p.currency !== l.currency) {
      add({ check: 'amount_mismatch', priority: 'P1', ref: l.localRef, title: 'Amount or currency mismatch', detail: `provider ${euros(p.amountCents, p.currency)}, ledger ${euros(l.amountCents, l.currency)}` });
    }

    if (p.refundedCents !== l.refundedCents) {
      add({ check: 'refund_mismatch', priority: 'P1', ref: l.localRef, title: 'Refund totals differ', detail: `provider refunded ${euros(p.refundedCents, p.currency)}, ledger ${euros(l.refundedCents, l.currency)}` });
    }

    if (l.tickets) {
      const { expected, issued, valid } = l.tickets;
      const fullyRefunded = p.refundedCents >= p.amountCents && p.amountCents > 0;
      if (!fullyRefunded && issued < expected) {
        add({ check: 'tickets_missing', priority: 'P0', ref: l.localRef, title: 'Paid order is missing tickets', detail: `${issued} of ${expected} tickets issued` });
      } else if (issued > expected) {
        add({ check: 'tickets_excess', priority: 'P1', ref: l.localRef, title: 'Order carries more tickets than paid for', detail: `${issued} tickets issued for ${expected}` });
      }
      if (fullyRefunded && valid > 0) {
        add({ check: 'ticket_valid_after_refund', priority: 'P1', ref: l.localRef, title: 'Ticket still valid after a full refund', detail: `${valid} valid ticket(s)` });
      }
    }

    if (l.documentIssued === false) {
      add({ check: 'missing_document', priority: 'P2', ref: l.localRef, title: 'Paid without an accounting document', detail: `${l.kind} paid; no invoice or receipt issued` });
    }
  }

  const fees = feePostings(Array.from(byProviderRef.values()));
  const feesPending = Array.from(byProviderRef.values()).filter((p) => MONEY_MOVED.has(p.status) && !p.fee).length;

  return {
    provider,
    window,
    compared: { provider: byProviderRef.size, local: local.length },
    findings: findings.sort((a, b) => a.priority.localeCompare(b.priority) || a.check.localeCompare(b.check) || a.ref.localeCompare(b.ref)),
    fees,
    feesPending,
  };
}

/** A finding as an incident condition (lib/ops/incidents.ts). Money incidents never auto-resolve. */
export function findingToCondition(finding: Finding): Condition {
  return {
    dedupeKey: `recon:${finding.check}:${finding.ref}`,
    priority: finding.priority,
    title: `${finding.title} (${finding.provider})`.slice(0, 200),
    division: DIVISION_BY_PROVIDER[finding.provider],
    subjectRef: finding.ref === '(withheld)' ? null : finding.ref,
  };
}
