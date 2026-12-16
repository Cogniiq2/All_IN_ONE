import type { LoadState } from '@/lib/admin/load-state';
import type { ProfitabilityView } from '@/lib/admin/ops-data';
import { COST_CATEGORY_LABEL, type CostCategory } from '@/lib/admin/atelier-orders';
import { formatEuro } from '@/lib/atelier/money';
import { percent } from '@/lib/admin/format';
import { Metric, Notice } from '@/components/admin/primitives';
import { StateNotice, ToneBadge } from '@/components/admin/ops/ops';

const euro = (cents: number) => formatEuro(cents, 'de');

/**
 * One evening's contribution, in integer cents. Only what was verified is
 * subtracted: refunds Stripe confirmed, fees Stripe reported, costs entered as
 * actual. An estimate is shown as an estimate and never enters the total.
 */
export function EditionProfitability({ view }: { view: LoadState<ProfitabilityView> }) {
  if (view.state !== 'ok') return <StateNotice state={view} subject="Profitability" />;
  const { figures: p, costs, fees } = view.data;
  const net = p.revenueCents - p.refundsCents;
  return (
    <div className="grid gap-4 pt-3">
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <Metric label="Revenue, verified payments" value={euro(p.revenueCents)} note={`${p.paidOrders} paid order(s)`} />
        <Metric label="Refunds, confirmed" value={p.refundsCents ? `−${euro(p.refundsCents)}` : euro(0)} note={p.refundsInFlightCents ? `${euro(p.refundsInFlightCents)} in flight, not subtracted` : 'confirmed by Stripe'} />
        <Metric
          label="Payment fees"
          value={p.feesVerifiedCents !== null ? `−${euro(p.feesVerifiedCents)}` : p.feesEstimatedCents !== null ? `≈ ${euro(p.feesEstimatedCents)}` : 'Not verified'}
          note={
            p.feesVerifiedCents !== null ? (
              <>verified · {fees?.source}</>
            ) : p.feesEstimatedCents !== null ? (
              <>
                <ToneBadge label="Estimated" tone="caution" ghost /> not subtracted
              </>
            ) : (
              'no reconciled Stripe fee yet; not subtracted'
            )
          }
        />
        <Metric label="Costs, actual" value={costs.state === 'ok' ? (p.costsActualCents ? `−${euro(p.costsActualCents)}` : euro(0)) : '—'} note={costs.state === 'ok' ? `budget ${euro(p.costsBudgetCents)}` : 'costs not readable'} />
        <Metric label="Contribution" value={euro(p.contributionCents)} note={p.marginRatio !== null ? `${percent(p.marginRatio)} of ${euro(net)} kept` : 'no net revenue yet'} />
      </div>

      {p.incomplete.length > 0 && (
        <Notice tone="neutral" title="Not final.">
          {p.incomplete.join(' · ')}. The contribution counts only verified figures; what is missing is absent, not zero.
        </Notice>
      )}

      {costs.state !== 'ok' ? (
        <StateNotice state={costs} subject="Edition costs" />
      ) : p.byCategory.length === 0 ? (
        <p className="bc-meta">No cost has been entered for this evening.</p>
      ) : (
        <div className="bc-table-wrap">
          <table className="bc-table">
            <thead>
              <tr>
                <th scope="col">Cost</th>
                <th scope="col" className="num">Budget</th>
                <th scope="col" className="num">Actual</th>
              </tr>
            </thead>
            <tbody>
              {p.byCategory.map((c) => (
                <tr key={c.category}>
                  <td>{COST_CATEGORY_LABEL[c.category as CostCategory] ?? c.category}</td>
                  <td className="num">{c.budgetCents ? euro(c.budgetCents) : <span className="dim">—</span>}</td>
                  <td className="num">{c.actualCents ? euro(c.actualCents) : <span className="dim">—</span>}</td>
                </tr>
              ))}
              <tr>
                <td style={{ fontWeight: 500 }}>Total</td>
                <td className="num">{euro(p.costsBudgetCents)}</td>
                <td className="num" style={{ fontWeight: 500 }}>{euro(p.costsActualCents)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <p className="bc-meta" style={{ fontSize: 12 }}>
        Contribution = verified payments − refunds Stripe confirmed − verified fees − actual costs. Budget lines and estimates are shown, never subtracted. Costs are recorded in the Atelier
        database (atelier.edition_costs).
      </p>
    </div>
  );
}
