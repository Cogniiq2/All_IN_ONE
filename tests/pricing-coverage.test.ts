import { describe, expect, it } from 'vitest';
import { analyzePricingCoverage, pricingFloorsFromEnv, type PricedDay } from '@/lib/ops/pricing-coverage';
import { deriveAlerts } from '@/lib/ops/alerts';

function run(slug: string, from: string, n: number, price: (i: number) => number | null, open = true): PricedDay[] {
  const out: PricedDay[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  for (let i = 0; i < n; i += 1) {
    out.push({ unitSlug: slug, date: d.toISOString().slice(0, 10), isAvailable: open, priceCents: price(i) });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const TODAY = '2026-12-16';

describe('pricing coverage', () => {
  it('a full, sane calendar raises nothing', () => {
    expect(analyzePricingCoverage(run('schulstrasse-i', TODAY, 400, () => 37400), { today: TODAY })).toEqual([]);
  });
  it('prices that end before 365 + 30 days are a short horizon', () => {
    const f = analyzePricingCoverage(run('schulstrasse-ii', TODAY, 200, () => 32400), { today: TODAY });
    expect(f).toEqual([{ unitSlug: 'schulstrasse-ii', code: 'HORIZON_SHORT', count: 1, dates: ['2027-07-03'] }]);
  });
  it('open unpriced nights and exact rack-rate nights are flagged per unit', () => {
    const days = [
      ...run('schulstrasse-i', TODAY, 400, (i) => (i === 10 ? null : i === 20 ? 19900 : 37400)),
      ...run('schulstrasse-ii', TODAY, 400, () => 32400),
    ];
    const f = analyzePricingCoverage(days, { today: TODAY });
    expect(f.map((x) => `${x.unitSlug}:${x.code}:${x.count}`)).toEqual(['schulstrasse-i:OPEN_UNPRICED:1', 'schulstrasse-i:RACK_RATE_PRICE:1']);
    expect(f[0].dates).toEqual(['2026-12-26']);
  });
  it('closed nights without a price are fine; past nights are ignored', () => {
    const days = [...run('schulstrasse-i', '2026-12-01', 15, () => null), ...run('schulstrasse-i', TODAY, 400, (i) => (i < 5 ? null : 37400), false)];
    expect(analyzePricingCoverage(days, { today: TODAY })).toEqual([]);
  });
  it('the floor is per unit and opt-in', () => {
    const days = run('schulstrasse-ii', TODAY, 400, (i) => (i === 3 ? 15000 : 32400));
    expect(analyzePricingCoverage(days, { today: TODAY })).toEqual([]);
    expect(analyzePricingCoverage(days, { today: TODAY, floorCents: { 'schulstrasse-ii': 25000 } })[0]).toMatchObject({ code: 'BELOW_FLOOR', count: 1 });
    expect(pricingFloorsFromEnv('{"schulstrasse-ii":25000,"x":"a","bad slug":1}')).toEqual({ 'schulstrasse-ii': 25000 });
    expect(pricingFloorsFromEnv('{oops')).toEqual({});
  });
  it('feeds the alert list', () => {
    const r = deriveAlerts({
      now: new Date('2026-12-16T12:00:00Z'), queues: [], databaseReachable: true, schedulers: [], attention: [], configFindings: [], inventory: [],
      pricing: [{ unitSlug: 'schulstrasse-i', code: 'RACK_RATE_PRICE', count: 2, dates: ['2027-01-01'] }],
    });
    expect(r.alerts.find((a) => a.code === 'PRICING_RACK_RATE_PRICE')).toMatchObject({ level: 'HIGH', count: 2 });
    const u = deriveAlerts({ now: new Date(), queues: [], databaseReachable: true, schedulers: [], attention: [], configFindings: [], inventory: [], pricing: null });
    expect(u.notInstrumented).toContain('pricing coverage');
  });
});
