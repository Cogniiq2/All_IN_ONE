/**
 * Beds24 returning NO offer for a stay means one of two different things:
 *
 *   • the nights went (Booking.com, Airbnb) — "just reserved", other dates;
 *   • a rate rule refuses the stay (minimum stay, short-stay restriction)
 *     while every night is still free — telling the guest "just reserved"
 *     would be untrue, and other dates would be refused by the same rule.
 *
 * The quote path asks a FRESH calendar to tell them apart. Only a calendar
 * that positively shows every night free yields `stay_unpriced`; anything
 * else — a taken night, an unknown night, an unreachable calendar — stays the
 * conflict it was.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryDay } from '@/lib/booking/types';

vi.mock('@/lib/supabase/server', () => ({ supabaseAdmin: () => { throw new Error('no db'); }, isSupabaseConfigured: () => true }));
vi.mock('@/lib/legal/readiness', () => ({
  bookingLegalGaps: () => [],
  resolveCheckoutTerms: () => ({
    cancellation: { version: 'c', text: { de: 'c', en: 'c' } },
    withdrawal: { version: 'w', text: { de: 'w', en: 'w' }, maxNights: 28 },
    agb: { version: 'a', path: '/agb' },
    privacy: { version: 'p', path: '/datenschutz' },
    price: { version: 'pr', statement: { de: 's', en: 's' }, onSiteCharges: [] },
    contractingParty: 'BoLaGio GmbH, X, 95444 Bayreuth',
    test: false,
  }),
}));
vi.mock('@/lib/booking/repository', () => ({
  findUnitBySlug: async () => ({
    id: 'u-no-offer', slug: 'schulstrasse-i', displayName: 'S', maxGuests: 4, minNights: null, currency: 'EUR', isBookable: true,
    timezone: 'Europe/Berlin', checkInTime: '15:00', checkOutTime: '11:00',
    providerRef: { provider: 'beds24', externalPropertyId: '1', externalRoomId: '2' },
  }),
  readInventory: async () => ({ days: [] }),
  OverlappingHoldError: class extends Error {},
}));

const calendars: Array<InventoryDay[] | Error> = [];
const fetchAvailability = vi.fn(async () => {
  const next = calendars.shift();
  if (!next || next instanceof Error) throw next ?? new Error('no calendar queued');
  return next;
});

vi.mock('@/lib/integrations/beds24', async () => {
  const { ProviderError } = await import('@/lib/integrations/provider');
  return {
    bookingProvider: () => ({
      fetchAvailability,
      fetchOffer: async () => {
        throw new ProviderError('availability_conflict', 'Beds24 returned no bookable offer', { reason: 'no_offers' });
      },
    }),
  };
});

import { getQuote, forgetLiveCalendar } from '@/lib/booking/service';
import { createLogger } from '@/lib/booking/logger';

const STAY = { unitSlug: 'schulstrasse-i', checkIn: '2027-01-19', checkOut: '2027-01-21', adults: 2, children: 0, bedroomPackage: 'one_bedroom' as const };

function day(date: string, available = true): InventoryDay {
  return { date, available, canCheckIn: true, canCheckOut: true };
}
const FREE = [day('2027-01-19'), day('2027-01-20'), day('2027-01-21')];

describe('a stay Beds24 offers no price for', () => {
  beforeEach(() => {
    calendars.length = 0;
    fetchAvailability.mockClear();
    forgetLiveCalendar('u-no-offer');
  });

  it('is "no online price" when a fresh calendar still shows every night free', async () => {
    calendars.push(FREE, FREE);
    await expect(getQuote(STAY, createLogger())).rejects.toMatchObject({ code: 'stay_unpriced' });
    // The second look was a fresh one, not the shared answer that let the stay through.
    expect(fetchAvailability).toHaveBeenCalledTimes(2);
  });

  it('stays a conflict when the fresh calendar shows a night taken', async () => {
    calendars.push(FREE, [day('2027-01-19'), day('2027-01-20', false), day('2027-01-21')]);
    await expect(getQuote(STAY, createLogger())).rejects.toMatchObject({ code: 'availability_conflict' });
  });

  it('stays a conflict when the fresh calendar does not know a night', async () => {
    calendars.push(FREE, [day('2027-01-19'), day('2027-01-21')]);
    await expect(getQuote(STAY, createLogger())).rejects.toMatchObject({ code: 'availability_conflict' });
  });

  it('stays a conflict when the calendar cannot be asked again', async () => {
    calendars.push(FREE, new Error('Beds24 unreachable'));
    await expect(getQuote(STAY, createLogger())).rejects.toMatchObject({ code: 'availability_conflict' });
  });
});
