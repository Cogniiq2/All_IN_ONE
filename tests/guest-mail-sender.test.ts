/** Who sends guest mail, and when the sender may run. The flow itself: tests/integration/guest-mail.test.ts. */
import { describe, expect, it } from 'vitest';
import { coreEmailConfig } from '@/lib/email/config';
import { GUEST_MAIL_EVENTS, guestSenderState } from '@/lib/messaging/guest-sender';
import { guestMailOwner } from '@/lib/messaging/owner';
import { GUEST_LIFECYCLE_KINDS, MESSAGE_KINDS } from '@/lib/messaging/templates';
import { isOpsEventType } from '@/lib/n8n/audience';

const READY = {
  APP_ENV: 'staging', BOLAGIO_GUEST_MAIL: 'app', BOLAGIO_MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 'x', BOLAGIO_MAIL_FROM: 'BoLaGio <a@example.com>',
  BOLAGIO_MAIL_ALLOWED_RECIPIENTS: 'a@example.com',
};
const state = (over: Record<string, string>) => { const env = { ...READY, ...over }; return guestSenderState(coreEmailConfig(env), env); };

describe('the owner switch', () => {
  it.each([[undefined, 'n8n'], ['', 'n8n'], ['true', 'n8n'], ['APP', 'n8n'], ['app', 'app'], [' app ', 'app']])('%s → %s', (value, owner) => {
    expect(guestMailOwner({ BOLAGIO_GUEST_MAIL: value })).toBe(owner);
  });

  it('is not implied by a transport that works', () => {
    expect(state({})).toEqual({ state: 'ready' });
    expect(state({ BOLAGIO_GUEST_MAIL: '' })).toMatchObject({ state: 'off' });
  });

  it('fails closed on a missing or contradictory transport, naming variables only', () => {
    expect(state({ RESEND_API_KEY: '' })).toEqual({ state: 'not_configured', reason: 'RESEND_API_KEY not set' });
    expect(state({ BOLAGIO_MAIL_FROM: '' })).toEqual({ state: 'not_configured', reason: 'BOLAGIO_MAIL_FROM not set' });
    expect(state({ BOLAGIO_MAIL_TRANSPORT: 'disabled' })).toMatchObject({ state: 'disabled' });
    expect(state({ BOLAGIO_MAIL_ALLOWED_RECIPIENTS: '' })).toMatchObject({ state: 'refused' });
  });
});

describe('the event table', () => {
  it('covers every kind of guest message exactly once', () => {
    const kinds = Object.values(GUEST_MAIL_EVENTS).map((e) => e.kind);
    expect([...kinds].sort()).toEqual([...MESSAGE_KINDS, ...GUEST_LIFECYCLE_KINDS].sort());
  });

  it('shares no event with n8n', () => {
    for (const type of Object.keys(GUEST_MAIL_EVENTS)) expect(isOpsEventType(type), type).toBe(false);
  });
});
