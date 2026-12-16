import { describe, expect, it } from 'vitest';
import { atelierCopy as C } from '@/lib/atelier/content';
import { maskEmail, successStateFor } from '@/lib/atelier/success';
import type { OrderStatus } from '@/lib/atelier/types';

const order = (status: OrderStatus) => ({ status, order_number: 'ATL-TEST-0001', email: 'guest@example.invalid', quantity: 2 });

describe('the Stripe return page says "booked" only after the verified webhook', () => {
  it('is paid only for a paid (or partially refunded) order in the database', () => {
    expect(successStateFor(order('paid'))).toEqual({ kind: 'paid', orderNumber: 'ATL-TEST-0001', email: 'g…@example.invalid', quantity: 2, editionSlug: null });
    expect(successStateFor(order('partially_refunded')).kind).toBe('paid');
  });

  it('shows "we are confirming your payment" while the order is still pending', () => {
    expect(successStateFor(order('pending'))).toEqual({ kind: 'pending', orderNumber: 'ATL-TEST-0001' });
    expect(successStateFor(order('expired')).kind).toBe('pending');
  });

  it('says review, or unknown, for everything else — never paid', () => {
    expect(successStateFor(order('requires_review')).kind).toBe('review');
    for (const s of ['cancelled', 'refund_pending', 'refunded'] as OrderStatus[]) expect(successStateFor(order(s)).kind).toBe('unknown');
    expect(successStateFor(null)).toEqual({ kind: 'unknown' });
  });

  it('masks the address', () => {
    expect(maskEmail('anna@example.de')).toBe('a…@example.de');
  });
});

describe('the review text follows the ticket conditions', () => {
  it('promises no response time and no refund deadline', () => {
    for (const text of [C.success.reviewText.de, C.success.reviewText.en, C.success.pendingText.de, C.success.pendingText.en]) {
      expect(text).not.toMatch(/Werktag|working day|24 ?h|Stunden|hours|innerhalb|within/i);
    }
    expect(C.success.reviewText.de).toContain('veranlassen wir die Erstattung');
  });
});
