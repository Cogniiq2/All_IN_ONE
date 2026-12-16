import { describe, expect, it } from 'vitest';
import {
  applyProviderEvent,
  backoffMs,
  DELIVERY_STATES,
  isDeliveryState,
  isTerminal,
  mapResendEvent,
  MAX_SEND_ATTEMPTS,
  nextAttemptAt,
  RESEND_EVENT_STATES,
  type DeliveryState,
} from '@/lib/email/delivery';

const TERMINAL: DeliveryState[] = ['bounced', 'complained', 'suppressed', 'dead'];

describe('delivery vocabulary', () => {
  it('knows its states and nothing else', () => {
    for (const s of DELIVERY_STATES) expect(isDeliveryState(s)).toBe(true);
    for (const s of ['sent', 'opened', '', null, 3]) expect(isDeliveryState(s)).toBe(false);
  });

  it('treats bounced, complained, suppressed and dead as terminal — and only those', () => {
    for (const s of DELIVERY_STATES) expect(isTerminal(s), s).toBe(TERMINAL.includes(s));
    expect(isTerminal(null)).toBe(false);
    expect(isTerminal(undefined)).toBe(false);
  });
});

describe('applyProviderEvent — monotonic', () => {
  it('moves forward along queued → processing → accepted → delayed → delivered', () => {
    const path: DeliveryState[] = ['queued', 'processing', 'accepted', 'delayed', 'delivered'];
    for (let i = 0; i < path.length - 1; i += 1) {
      expect(applyProviderEvent(path[i], path[i + 1])).toEqual({ state: path[i + 1], applied: true });
    }
  });

  it('never moves backward', () => {
    expect(applyProviderEvent('delivered', 'accepted')).toEqual({ state: 'delivered', applied: false, reason: 'not_forward' });
    expect(applyProviderEvent('delivered', 'delayed')).toEqual({ state: 'delivered', applied: false, reason: 'not_forward' });
    expect(applyProviderEvent('delayed', 'accepted')).toEqual({ state: 'delayed', applied: false, reason: 'not_forward' });
  });

  it('applies the first event to a row with no state yet', () => {
    expect(applyProviderEvent(null, 'accepted')).toEqual({ state: 'accepted', applied: true });
    expect(applyProviderEvent(undefined, 'delivered')).toEqual({ state: 'delivered', applied: true });
  });

  it('lets a terminal event override any non-terminal state, even delivered', () => {
    for (const t of TERMINAL) {
      for (const s of DELIVERY_STATES.filter((x) => !TERMINAL.includes(x))) {
        expect(applyProviderEvent(s, t), `${s} → ${t}`).toEqual({ state: t, applied: true });
      }
    }
  });

  it('never leaves a terminal state', () => {
    for (const t of TERMINAL) {
      for (const s of DELIVERY_STATES) {
        expect(applyProviderEvent(t, s)).toMatchObject({ state: t, applied: false });
      }
    }
  });

  it('reports a repeat as same, not applied', () => {
    expect(applyProviderEvent('delivered', 'delivered')).toEqual({ state: 'delivered', applied: false, reason: 'same' });
  });

  it('is order-independent for the final state of any event sequence', () => {
    const events: DeliveryState[] = ['accepted', 'delayed', 'delivered'];
    const perms = [
      [0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0],
    ];
    for (const p of perms) {
      let s: DeliveryState | null = 'processing';
      for (const i of p) s = applyProviderEvent(s, events[i]).state;
      expect(s).toBe('delivered');
    }
  });
});

describe('Resend mapping', () => {
  it('maps delivery events and ignores engagement events', () => {
    expect(mapResendEvent('email.sent')).toBe('accepted');
    expect(mapResendEvent('email.delivered')).toBe('delivered');
    expect(mapResendEvent('email.delivery_delayed')).toBe('delayed');
    expect(mapResendEvent('email.bounced')).toBe('bounced');
    expect(mapResendEvent('email.complained')).toBe('complained');
    expect(mapResendEvent('email.opened')).toBeNull();
    expect(mapResendEvent('email.clicked')).toBeNull();
    expect(mapResendEvent('constructor')).toBeNull();
    expect(mapResendEvent('__proto__')).toBeNull();
  });

  it('maps only to known states', () => {
    for (const v of Object.values(RESEND_EVENT_STATES)) if (v !== null) expect(isDeliveryState(v)).toBe(true);
  });
});

describe('retry policy', () => {
  it('backs off exponentially from one minute, capped at six hours', () => {
    expect(backoffMs(1)).toBe(60_000);
    expect(backoffMs(2)).toBe(120_000);
    expect(backoffMs(4)).toBe(480_000);
    expect(backoffMs(30)).toBe(6 * 3_600_000);
    expect(backoffMs(0)).toBe(60_000);
  });

  it('computes the next attempt time', () => {
    expect(nextAttemptAt(3, new Date('2027-01-01T00:00:00Z'))).toBe('2027-01-01T00:04:00.000Z');
  });

  it('gives up after a bounded number of attempts', () => {
    expect(MAX_SEND_ATTEMPTS).toBeGreaterThanOrEqual(3);
    expect(MAX_SEND_ATTEMPTS).toBeLessThanOrEqual(12);
  });
});
