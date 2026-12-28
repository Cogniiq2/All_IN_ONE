import { describe, expect, it } from 'vitest';
import { todayIso } from '@/lib/booking/availability';
import { propertyToday } from '@/lib/booking/stay-rules';

describe('the first day a guest can choose', () => {
  it.each([
    ['2026-07-01T21:30:00Z', '2026-07-01'], // 23:30 in Bayreuth
    ['2026-07-01T22:30:00Z', '2026-07-02'], // 00:30 in Bayreuth, still the 1st in New York
    ['2026-12-31T22:59:59Z', '2026-12-31'],
    ['2026-12-31T23:00:00Z', '2027-01-01'],
  ])('%s is %s, whatever clock the visitor has', (instant, day) => {
    expect(todayIso(new Date(instant))).toBe(day);
    expect(propertyToday(new Date(instant))).toBe(day); // the rule the server applies
  });
});
