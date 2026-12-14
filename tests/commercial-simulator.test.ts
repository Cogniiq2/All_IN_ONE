import { describe, expect, it } from 'vitest';
import { simulateMargins } from '@/lib/pricing/simulator';
import { PROPOSED_POLICY_DOCUMENT } from '@/lib/pricing/policy-form';

const base = {
  document: PROPOSED_POLICY_DOCUMENT,
  unitSlug: 'schulstrasse-i',
  checkIn: '2027-02-08',
  nights: 3,
  listCents: 141_900,
  otaCommissionBps: 1_500,
  cardFeeBps: 150,
  cardFixedCents: 25,
};

describe('margin simulator', () => {
  it('uses the engine for the reduction and integer fees', () => {
    const [ota, pub, mem] = simulateMargins(base);
    expect(ota).toMatchObject({ guestPaysCents: 141_900, feesCents: 21_285, keepsCents: 120_615, versusOtaCents: 0 });
    expect(pub.reductionCents).toBe(7_095);
    expect(pub.guestPaysCents).toBe(134_805);
    expect(pub.feesCents).toBe(2_022 + 25); // 1.5 % of 1,348.05 = 20.22
    expect(pub.keepsCents).toBe(134_805 - 2_047);
    expect(pub.versusOtaCents).toBe(pub.keepsCents - 120_615);
    expect(mem.reductionCents).toBe(11_352);
    for (const row of [ota, pub, mem]) {
      expect(row.guestPaysCents - row.feesCents).toBe(row.keepsCents);
      expect(Number.isInteger(row.feesCents)).toBe(true);
    }
  });

  it('names the excluded period when no reduction applies', () => {
    const [, pub, mem] = simulateMargins({ ...base, checkIn: '2027-07-30' });
    expect(pub.reductionCents).toBe(0);
    expect(pub.note).toBe('Bayreuther Festspiele 2027');
    expect(mem.reductionCents).toBe(0);
  });

  it('without a version, direct is the list price less card fees', () => {
    const [, pub] = simulateMargins({ ...base, document: null });
    expect(pub.reductionCents).toBe(0);
    expect(pub.guestPaysCents).toBe(141_900);
    expect(pub.note).toBe('no version selected');
  });
});
