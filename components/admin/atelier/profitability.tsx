import type { LoadState } from '@/lib/admin/load-state';
import type { EditionEconomics } from '@/lib/atelier/economics';
import { formatEuro } from '@/lib/atelier/money';
import { formatBpAsPercent } from '@/lib/atelier/admin-input';
import { percent } from '@/lib/admin/format';
import { Metric, Notice } from '@/components/admin/primitives';
import { StateNotice, ToneBadge } from '@/components/admin/ops/ops';
import { AddCostForm, CostEntryActions } from '@/components/admin/atelier/costs';

const euro = (cents: number) => formatEuro(cents, 'de');
const signed = (cents: number) => (cents === 0 ? euro(0) : cents > 0 ? `+${euro(cents)}` : `−${euro(-cents)}`);
const when = (iso: string) => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' });

/**
 * One evening's contribution, in integer cents (04 §4.8). Only what was
 * verified is subtracted: refunds Stripe confirmed, fees Stripe reported
 * (stored balance transactions), live actual costs. Budget lines, voided
 * entries and pending fees are shown and never enter the total.
 *
 * `controls`: the operator may enter costs (`atelier.edit`); `readOnly`: the
 * page shows demo figures, so every command is refused ("Preview — read-only").
 */
export function EditionProfitability({ view, editionId, controls, readOnly }: { view: LoadState<EditionEconomics>; editionId: string; controls: boolean; readOnly: boolean }) {
  if (view.state !== 'ok') return <StateNotice state={view} subject="Profitability" />;
  const { figures: p, entries, budget, fees, label } = view.data;
  const net = p.revenueCents - p.refundsCents;
  const feeSummary = fees.state === 'ok' ? fees.data : null;
  const feePaymentCount = feeSummary ? feeSummary.verifiedPayments + feeSummary.pendingPayments : 0;

  return (
    <div className="grid gap-4 pt-3">
      {label && (
        <p className="bc-meta">
          <ToneBadge label={label} tone="caution" /> Demonstration figures: no evening, cost or payment here is real.
        </p>
      )}
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <Metric label="Revenue, verified payments" value={euro(p.revenueCents)} note={`${p.paidOrders} paid order(s)`} />
        <Metric label="Refunds, confirmed" value={p.refundsCents ? `−${euro(p.refundsCents)}` : euro(0)} note={p.refundsInFlightCents ? `${euro(p.refundsInFlightCents)} in flight, not subtracted` : 'confirmed by Stripe'} />
        <Metric
          label="Stripe fees"
          value={p.feesVerifiedCents !== null ? `−${euro(p.feesVerifiedCents)}` : 'Not verified'}
          note={
            !feeSummary ? (
              'fees could not be read; not subtracted'
            ) : p.feesVerifiedCents !== null ? (
              <>
                verified for {feeSummary.verifiedPayments} of {feePaymentCount} payment(s)
                {feeSummary.pendingPayments > 0 && (
                  <>
                    {' '}
                    · <ToneBadge label={`${feeSummary.pendingPayments} pending`} tone="caution" ghost />
                  </>
                )}
              </>
            ) : feePaymentCount > 0 ? (
              `Stripe has not reported the fee for ${feePaymentCount} payment(s) yet; not subtracted`
            ) : (
              'no verified payment yet'
            )
          }
        />
        <Metric label="Costs, actual" value={entries.state === 'ok' ? (p.costsActualCents ? `−${euro(p.costsActualCents)}` : euro(0)) : '—'} note={entries.state === 'ok' ? `budget ${euro(p.costsBudgetCents)}` : 'costs not readable'} />
        <Metric label="Contribution" value={euro(p.contributionCents)} note={p.marginRatio !== null ? `${percent(p.marginRatio)} of ${euro(net)} kept` : 'no net revenue yet'} />
      </div>

      {p.incomplete.length > 0 && (
        <Notice tone="neutral" title="Not final.">
          {p.incomplete.join(' · ')}. The contribution counts only verified figures; what is missing is absent, not zero.
        </Notice>
      )}

      {entries.state !== 'ok' ? (
        <StateNotice state={entries} subject="Edition costs" />
      ) : (
        <>
          {budget.length > 0 && (
            <div className="bc-table-wrap">
              <table className="bc-table">
                <caption className="sr-only">Budget against actual costs, per category</caption>
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col" className="num">Budget</th>
                    <th scope="col" className="num">Actual</th>
                    <th scope="col" className="num">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {budget.map((c) => (
                    <tr key={c.category}>
                      <td>{c.label}</td>
                      <td className="num">{c.budgetCents ? euro(c.budgetCents) : <span className="dim">—</span>}</td>
                      <td className="num">{c.actualCents ? euro(c.actualCents) : <span className="dim">—</span>}</td>
                      <td className="num dim">{c.varianceCents === null ? '—' : signed(c.varianceCents)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td style={{ fontWeight: 500 }}>Total</td>
                    <td className="num">{euro(p.costsBudgetCents)}</td>
                    <td className="num" style={{ fontWeight: 500 }}>{euro(p.costsActualCents)}</td>
                    <td className="num dim">{p.costsBudgetCents && p.costsActualCents ? signed(p.costsActualCents - p.costsBudgetCents) : '—'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {entries.data.length === 0 ? (
            <p className="bc-meta">No cost has been entered for this evening.</p>
          ) : (
            <div className="bc-table-wrap">
              <table className="bc-table">
                <caption className="sr-only">Every cost entry, voided ones included</caption>
                <thead>
                  <tr>
                    <th scope="col">Entry</th>
                    <th scope="col" className="num">Amount</th>
                    <th scope="col">Supplier · document</th>
                    <th scope="col">Recorded</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.data.map((e) => (
                    <tr key={e.id} style={e.voided ? { opacity: 0.66 } : undefined}>
                      <td>
                        {e.categoryLabel} <span className="bc-badge" data-tone={e.kind === 'actual' ? 'neutral' : 'muted'}>{e.kind}</span>
                        {e.voided && <> <span className="bc-badge" data-tone="muted">voided</span></>}
                        {e.correctsId && <div className="bc-meta">replaces an earlier entry</div>}
                        {e.note && <div className="bc-meta">{e.note}</div>}
                      </td>
                      <td className="num">
                        <span style={e.voided ? { textDecoration: 'line-through' } : undefined}>{euro(e.amountCents)}</span>
                        {e.vatRateBp !== null && <div className="bc-meta">VAT {formatBpAsPercent(e.vatRateBp)} %</div>}
                      </td>
                      <td>
                        {e.supplier ?? <span className="dim">—</span>}
                        {e.documentRef && <div className="bc-meta">{e.documentRef}</div>}
                      </td>
                      <td style={{ whiteSpace: 'normal', minWidth: 220 }}>
                        <span className="bc-meta">{when(e.enteredAt)} · {e.enteredBy}</span>
                        {e.voided && <div className="bc-meta">voided {when(e.voided.at)} · {e.voided.by}: {e.voided.reason}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {controls && entries.state === 'ok' && entries.data.some((e) => !e.voided) && (
        <details className="bc-details">
          <summary>Correct or void an entry</summary>
          <div className="grid gap-3" style={{ marginTop: 8 }}>
            {entries.data.filter((e) => !e.voided).map((e) => (
              <div key={e.id} className="grid gap-2" style={{ borderTop: '1px solid hsl(var(--bc-line))', paddingTop: 12, minWidth: 0 }}>
                <div className="bc-meta">
                  {e.categoryLabel} · {e.kind} · {euro(e.amountCents)}
                  {e.supplier ? ` · ${e.supplier}` : ''}
                  {e.documentRef ? ` · ${e.documentRef}` : ''}
                </div>
                <CostEntryActions editionId={editionId} entry={e} readOnly={readOnly} />
              </div>
            ))}
          </div>
        </details>
      )}

      {controls && entries.state === 'ok' && (
        <details className="bc-details">
          <summary>Add a cost</summary>
          <AddCostForm editionId={editionId} readOnly={readOnly} />
        </details>
      )}

      <p className="bc-meta" style={{ fontSize: 12 }}>
        Contribution = verified payments − refunds Stripe confirmed − Stripe fees Stripe reported − live actual costs. Budget lines, voided entries and pending fees are shown, never
        subtracted. An entry is never edited or deleted: it is voided or corrected, with the reason, and both stay on the record (atelier.edition_costs). Stripe fees are Stripe’s own
        balance-transaction figures, stored after each verified payment (atelier.payment_fees).
      </p>
    </div>
  );
}
