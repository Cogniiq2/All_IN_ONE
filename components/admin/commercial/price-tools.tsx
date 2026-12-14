'use client';

import { useMemo, useState, useTransition } from 'react';
import { ResultNotice } from '@/components/admin/finance/controls';
import { previewAction, type CommercialResult, type PreviewLine } from '@/lib/pricing/actions';
import type { PolicyDocument } from '@/lib/pricing/commercial-policy';
import { parseEuroToCents, parsePercentToBps } from '@/lib/pricing/policy-form';
import { simulateMargins, type SimulationRow } from '@/lib/pricing/simulator';

export interface VersionOption {
  id: string;
  version: number;
  status: string;
  document: PolicyDocument | null;
}

const eur = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const money = (cents: number) => eur.format(cents / 100);

function VersionSelect({ versions, value, onChange }: { versions: VersionOption[]; value: string; onChange: (id: string) => void }) {
  return (
    <label className="bc-field">
      <span className="bc-label">Version</span>
      <select className="bc-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— none (the plain Beds24 offer) —</option>
        {versions.filter((v) => v.document).map((v) => (
          <option key={v.id} value={v.id}>v{v.version} · {v.status}</option>
        ))}
      </select>
    </label>
  );
}

/* ── Live preview ────────────────────────────────────────────────────── */

export function LivePreview({ versions, units }: { versions: VersionOption[]; units: Array<{ slug: string; name: string }> }) {
  const [policyId, setPolicyId] = useState(versions.find((v) => v.status === 'active')?.id ?? versions.find((v) => v.document)?.id ?? '');
  const [pending, start] = useTransition();
  const [result, setResult] = useState<CommercialResult | null>(null);

  return (
    <form
      className="bc-fin-form"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        start(async () => {
          setResult(
            await previewAction({
              unitSlug: String(fd.get('unit')),
              checkIn: String(fd.get('check_in')),
              checkOut: String(fd.get('check_out')),
              adults: Number(fd.get('adults')),
              bedroomPackage: fd.get('package') === 'one_bedroom' ? 'one_bedroom' : 'two_bedroom',
              policyId,
            })
          );
        });
      }}
    >
      <div className="row">
        <label className="bc-field"><span className="bc-label">Residence</span>
          <select name="unit" className="bc-select">{units.map((u) => <option key={u.slug} value={u.slug}>{u.name}</option>)}</select>
        </label>
        <label className="bc-field"><span className="bc-label">Arrival</span><input name="check_in" type="date" className="bc-input" required /></label>
        <label className="bc-field"><span className="bc-label">Departure</span><input name="check_out" type="date" className="bc-input" required /></label>
        <label className="bc-field"><span className="bc-label">Bedroom setup</span>
          <select name="package" className="bc-select" defaultValue="one_bedroom"><option value="one_bedroom">1 bedroom</option><option value="two_bedroom">2 bedrooms</option></select>
        </label>
        <label className="bc-field"><span className="bc-label">Adults</span><input name="adults" type="number" min={1} max={4} defaultValue={2} className="bc-input" /></label>
        <VersionSelect versions={versions} value={policyId} onChange={setPolicyId} />
      </div>
      <div><button type="submit" className="bc-btn primary" disabled={pending || !policyId}>{pending ? 'Asking Beds24…' : 'Price this stay'}</button></div>
      {result && !result.ok && <ResultNotice result={result} success={() => ''} />}
      {result?.ok && <PreviewTable result={result as Extract<CommercialResult, { ok: true }>} />}
    </form>
  );
}

function PreviewTable({ result }: { result: Record<string, unknown> }) {
  const lines = result.lines as PreviewLine[];
  const offer = result.offerTotalCents as number;
  return (
    <div className="grid gap-2">
      <div className="bc-table-wrap">
        <table className="bc-table">
          <thead><tr><th scope="col">Guest</th><th scope="col" className="bc-num">Beds24 offer</th><th scope="col" className="bc-num">Advantage</th><th scope="col" className="bc-num">Guest pays</th></tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.tier}>
                <td>{l.tier === 'member' ? 'Member (Residence Privileges)' : 'Every guest booking direct'}</td>
                <td className="bc-num">{money(offer)}</td>
                <td className="bc-num">{l.adjustmentCents === 0 ? '—' : money(l.adjustmentCents)}</td>
                <td className="bc-num"><strong>{money(l.totalCents)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="bc-meta">
        Live Beds24 offer for {String(result.nights)} night(s), priced with v{String(result.version)}
        {result.pricingSource === 'fixture' ? ' — FIXTURE prices (Beds24 mock mode), not BoLaGio rates' : ''}. Nothing was written anywhere.
      </p>
    </div>
  );
}

/* ── Margin simulator ────────────────────────────────────────────────── */

const CHANNEL_LABEL: Record<SimulationRow['channel'], string> = {
  ota: 'Booking.com (same list price assumed)',
  direct_public: 'Direct, every guest',
  direct_member: 'Direct, member',
};

export function MarginSimulator({ versions, units }: { versions: VersionOption[]; units: Array<{ slug: string; name: string }> }) {
  const [policyId, setPolicyId] = useState(versions.find((v) => v.status === 'active')?.id ?? versions.find((v) => v.document)?.id ?? '');
  const [unitSlug, setUnitSlug] = useState(units[0]?.slug ?? '');
  const [checkIn, setCheckIn] = useState('2027-02-08');
  const [nights, setNights] = useState('3');
  const [list, setList] = useState('1.419,00');
  const [commission, setCommission] = useState('15');
  const [cardPct, setCardPct] = useState('1,5');
  const [cardFixed, setCardFixed] = useState('0,25');

  const parsed = useMemo(() => {
    const listCents = parseEuroToCents(list);
    const n = Number.parseInt(nights, 10);
    const otaBps = parsePercentToBps(commission);
    const cardBps = parsePercentToBps(cardPct);
    const fixed = parseEuroToCents(cardFixed);
    if (!listCents || !Number.isInteger(n) || n < 1 || n > 365 || otaBps === null || cardBps === null || fixed === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(checkIn)) return null;
    return simulateMargins({
      document: versions.find((v) => v.id === policyId)?.document ?? null,
      unitSlug,
      checkIn,
      nights: n,
      listCents,
      otaCommissionBps: otaBps,
      cardFeeBps: cardBps,
      cardFixedCents: fixed ?? 0,
    });
  }, [versions, policyId, unitSlug, checkIn, nights, list, commission, cardPct, cardFixed]);

  return (
    <div className="bc-fin-form">
      <div className="row">
        <VersionSelect versions={versions} value={policyId} onChange={setPolicyId} />
        <label className="bc-field"><span className="bc-label">Residence</span>
          <select className="bc-select" value={unitSlug} onChange={(e) => setUnitSlug(e.target.value)}>{units.map((u) => <option key={u.slug} value={u.slug}>{u.name}</option>)}</select>
        </label>
        <label className="bc-field"><span className="bc-label">Arrival</span><input type="date" className="bc-input" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} /></label>
        <label className="bc-field"><span className="bc-label">Nights</span><input className="bc-input" inputMode="numeric" value={nights} onChange={(e) => setNights(e.target.value)} /></label>
        <label className="bc-field"><span className="bc-label">Beds24 price, whole stay €</span><input className="bc-input" inputMode="decimal" value={list} onChange={(e) => setList(e.target.value)} /></label>
      </div>
      <div className="row">
        <label className="bc-field"><span className="bc-label">Booking.com commission %</span><input className="bc-input" inputMode="decimal" value={commission} onChange={(e) => setCommission(e.target.value)} /></label>
        <label className="bc-field"><span className="bc-label">Card fee %</span><input className="bc-input" inputMode="decimal" value={cardPct} onChange={(e) => setCardPct(e.target.value)} /></label>
        <label className="bc-field"><span className="bc-label">Card fee per payment €</span><input className="bc-input" inputMode="decimal" value={cardFixed} onChange={(e) => setCardFixed(e.target.value)} /></label>
      </div>
      <p className="bc-meta" style={{ marginTop: -4 }}>
        The three fees are assumptions to replace with your own: the commission in your Booking.com contract and your payment provider’s price list.
      </p>
      {parsed ? (
        <div className="bc-table-wrap">
          <table className="bc-table">
            <thead><tr><th scope="col">Channel</th><th scope="col" className="bc-num">Guest pays</th><th scope="col" className="bc-num">Fees (est.)</th><th scope="col" className="bc-num">BoLaGio keeps (est.)</th><th scope="col" className="bc-num">vs Booking.com</th></tr></thead>
            <tbody>
              {parsed.map((r) => (
                <tr key={r.channel}>
                  <td>{CHANNEL_LABEL[r.channel]}{r.note ? <span className="bc-meta"> · no reduction: {r.note.replace(/_/g, ' ')}</span> : null}</td>
                  <td className="bc-num">{money(r.guestPaysCents)}</td>
                  <td className="bc-num">{money(r.feesCents)}</td>
                  <td className="bc-num"><strong>{money(r.keepsCents)}</strong></td>
                  <td className="bc-num">{r.channel === 'ota' ? '—' : `${r.versusOtaCents >= 0 ? '+' : ''}${money(r.versusOtaCents)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="bc-meta">Enter a price, nights and the three assumptions to see the comparison.</p>
      )}
      <p className="bc-meta">
        ESTIMATE. Fees are your assumptions, not provider figures; VAT, cleaning and the payout timing are not included; the
        Booking.com price is assumed equal to the Beds24 offer (true only without a channel multiplier — decision D-02).
      </p>
    </div>
  );
}
