import { describe, expect, it } from 'vitest';
import { deriveAvailability, schemaAvailability } from '@/lib/atelier/availability';
import { formatEuro, vatContained } from '@/lib/atelier/money';
import { fromDatabaseError } from '@/lib/atelier/types';

const now = new Date('2027-03-01T12:00:00Z');
const ed = {
  remaining: 20, capacity: 20, startsAt: '2027-03-10T18:30:00Z', salesOpenAt: null, salesCloseAt: null,
  cancelled: false, vatConfigured: true, priceCents: 5900,
};

describe('availability — honest scarcity', () => {
  it('maps real counts only', () => {
    expect(deriveAvailability(ed, now)).toEqual({ state: 'available', remaining: 20, bookable: true });
    expect(deriveAvailability({ ...ed, remaining: 6 }, now).state).toBe('available');
    expect(deriveAvailability({ ...ed, remaining: 5 }, now).state).toBe('few');
    expect(deriveAvailability({ ...ed, remaining: 0 }, now)).toMatchObject({ state: 'sold_out', bookable: false });
    expect(deriveAvailability({ ...ed, remaining: 99 }, now).remaining).toBe(20);
  });
  it('respects the sales window, cancellation, the past and missing VAT', () => {
    expect(deriveAvailability({ ...ed, salesOpenAt: '2027-03-05T00:00:00Z' }, now).state).toBe('coming_soon');
    expect(deriveAvailability({ ...ed, salesCloseAt: '2027-03-01T00:00:00Z' }, now).state).toBe('closed');
    expect(deriveAvailability({ ...ed, cancelled: true }, now).state).toBe('cancelled');
    expect(deriveAvailability({ ...ed, startsAt: '2027-02-01T00:00:00Z' }, now).state).toBe('past');
    expect(deriveAvailability({ ...ed, vatConfigured: false }, now)).toMatchObject({ state: 'not_on_sale', bookable: false });
  });
  it('maps to schema.org', () => {
    expect(schemaAvailability(deriveAvailability(ed, now))).toBe('https://schema.org/InStock');
    expect(schemaAvailability(deriveAvailability({ ...ed, remaining: 0 }, now))).toBe('https://schema.org/SoldOut');
  });
});

describe('money — integer cents', () => {
  it('formats without floating point', () => {
    expect(formatEuro(5900, 'de')).toBe('59,00 €');
    expect(formatEuro(119000, 'de')).toBe('1.190,00 €');
    expect(formatEuro(6900, 'en')).toBe('€69.00');
    expect(() => formatEuro(59.5)).toThrow();
  });
  it('computes contained VAT half-up in integers', () => {
    expect(vatContained(5900, 1900)).toBe(942); // 5900·19/119 = 942.02
    expect(vatContained(11900, 1900)).toBe(1900);
    expect(vatContained(5900, 0)).toBe(0);
  });
});

describe('database errors', () => {
  it('maps atelier:<code> and keeps the rest opaque', () => {
    expect(fromDatabaseError('atelier:capacity:3')).toMatchObject({ code: 'capacity', remaining: 3 });
    expect(fromDatabaseError('atelier:quantity_limit')).toMatchObject({ code: 'quantity_limit' });
    expect(fromDatabaseError('atelier:session_already_attached')).toMatchObject({ code: 'unavailable' });
    expect(fromDatabaseError('permission denied for schema atelier')).toBeNull();
  });
});
