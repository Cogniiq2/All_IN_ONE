import 'server-only';
import type { AtelierPaymentFeeRow, EditionCostRow } from '@/lib/platform/schema';
import { editionProfitability, type FeeFigure, type Profitability } from '@/lib/admin/atelier-orders';
import { fromFailure, loaded, unknownState, type LoadState } from '@/lib/admin/load-state';
import type { AdminOrder } from './admin-types';
import { budgetVsActual, costLedger, liveCosts, type BudgetLine, type CostEntry } from './costs';
import { editionFeeSummary, type EditionFeeSummary } from './fees';
import { PREVIEW_FIGURES_LABEL, previewEditionCosts, previewEditionFees } from './preview';
import { listEditionCosts, paymentFeesForOrders } from './repository';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * One evening's economics for BoLaGio Control (04 §4.8): the cost record,
 * budget vs actual, Stripe's own fees and the contribution.
 *
 *   contribution = revenue from verified payments
 *                − refunds Stripe confirmed
 *                − Stripe fees that are VERIFIED (stored balance transactions)
 *                − live (non-voided) actual costs
 *
 * A fee Stripe has not reported yet is "pending" — counted, shown, never
 * estimated and never subtracted. Budget lines are shown, never subtracted.
 *
 * `source` is decided by the page (Control's `atelierSource()`): `demo` reads
 * the labelled preview figures (lib/atelier/preview.ts) and constructs no
 * database client; `live` reads the Atelier database; `unknown` reads nothing.
 * ══════════════════════════════════════════════════════════════════════════
 */

export interface EditionEconomics {
  figures: Profitability;
  /** Every entry, voided ones included (they stay on the record). */
  entries: LoadState<CostEntry[]>;
  budget: BudgetLine[];
  fees: LoadState<EditionFeeSummary>;
  /** Shown on demo figures. */
  label: string | null;
}

const FEE_SOURCE = 'Stripe balance transactions';

export function economicsFrom(
  orders: readonly AdminOrder[],
  costs: LoadState<EditionCostRow[]>,
  fees: LoadState<AtelierPaymentFeeRow[]>,
  label: string | null,
  now: Date,
): EditionEconomics {
  const input = orders.map((o) => ({ status: o.status, paidAt: o.paidAt, amountReceivedCents: o.amountReceivedCents, refunds: o.refunds.map((r) => ({ status: r.status, amountCents: r.amountCents })) }));
  const rows = costs.state === 'ok' ? costs.data : null;
  const summary = fees.state === 'ok' ? editionFeeSummary(orders, fees.data) : null;
  // Only Stripe's own reported fees are subtracted; none reported → "not verified".
  const feeFigure: FeeFigure | null = summary && summary.verifiedPayments > 0 ? { basis: 'verified', cents: summary.verifiedCents, source: FEE_SOURCE } : null;
  const figures = editionProfitability({ orders: input, costs: rows ? liveCosts(rows) : null, fees: feeFigure });
  if (summary && summary.verifiedPayments > 0 && summary.pendingPayments > 0) {
    figures.incomplete.push(`Stripe fee pending for ${summary.pendingPayments} payment(s)`);
  }
  if (summary && summary.otherCurrency > 0) figures.incomplete.push(`${summary.otherCurrency} fee(s) in another currency, not added`);
  if (fees.state !== 'ok') figures.incomplete.push('payment fees could not be read');
  return {
    figures,
    entries: rows ? loaded(costLedger(rows), costs.state === 'ok' && costs.demo, now) : (costs as LoadState<CostEntry[]>),
    budget: rows ? budgetVsActual(rows) : [],
    fees: summary ? loaded(summary, fees.state === 'ok' && fees.demo, now) : (fees as LoadState<EditionFeeSummary>),
    label,
  };
}

export async function loadEditionEconomics(
  editionId: string,
  orders: readonly AdminOrder[],
  source: 'demo' | 'live' | 'unknown',
  now: Date = new Date(),
): Promise<LoadState<EditionEconomics>> {
  if (source === 'unknown') return unknownState('The Atelier database is not configured on this deployment, so this is not measured.', now);
  if (source === 'demo') {
    const e = economicsFrom(orders, loaded(previewEditionCosts(editionId, now), true, now), loaded(previewEditionFees(editionId, now), true, now), PREVIEW_FIGURES_LABEL, now);
    return loaded(e, true, now);
  }
  const [costs, fees] = await Promise.all([
    listEditionCosts(editionId).then(
      (rows) => loaded(rows, false, now),
      (cause) => fromFailure<EditionCostRow[]>(cause, 'edition costs (atelier.edition_costs, Atelier migration 20261217120000)', now),
    ),
    paymentFeesForOrders(orders.map((o) => o.id)).then(
      (rows) => loaded(rows, false, now),
      (cause) => fromFailure<AtelierPaymentFeeRow[]>(cause, 'payment fees (atelier.payment_fees, Atelier migration 20261217120000)', now),
    ),
  ]);
  return loaded(economicsFrom(orders, costs, fees, null, now), false, now);
}
