/**
 * The Resend transport and the core mail configuration. No network: fetch is
 * a fake. Key-shaped values are assembled at runtime.
 */

import { describe, expect, it } from 'vitest';
import { recipientAllowed, sendViaResend, type OutgoingMail, type ResendTransportConfig } from '@/lib/email/transport';
import { coreEmailConfig } from '@/lib/email/config';

const KEY = ['re', 'test', 'transport', 'key'].join('_');

const CONFIG: ResendTransportConfig = {
  transport: 'resend',
  resendApiKey: KEY,
  from: 'BoLaGio <mail@example.invalid>',
  replyTo: 'team@example.invalid',
  allowedRecipients: null,
  environment: 'staging',
};

const MAIL: OutgoingMail = {
  to: 'guest@example.invalid',
  subject: 'Ihre Tickets',
  html: '<p>x</p>',
  text: 'x',
  idempotencyKey: 'row-1',
  tags: { division: 'atelier', kind: 'order_confirmation' },
  correlationId: 'corr-1',
};

function fakeFetch(status: number, body: unknown = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe('sendViaResend', () => {
  it('sends with Idempotency-Key, tags, correlation header, Reply-To and inline attachments', async () => {
    const { impl, calls } = fakeFetch(200, { id: 'em_1' });
    const r = await sendViaResend(CONFIG, { ...MAIL, replyTo: 'clara@example.invalid', attachments: [{ filename: 'ticket-1.png', content: 'AAAA', contentId: 'ticket-1', contentType: 'image/png' }] }, impl);
    expect(r).toEqual({ accepted: true, providerMessageId: 'em_1' });
    const { url, init } = calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    const headers = init.headers as Record<string, string>;
    expect(headers['idempotency-key']).toBe('row-1');
    expect(headers.authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(String(init.body));
    expect(body.reply_to).toBe('clara@example.invalid');
    expect(body.tags).toEqual([
      { name: 'division', value: 'atelier' },
      { name: 'kind', value: 'order_confirmation' },
      { name: 'env', value: 'staging' },
    ]);
    expect(body.headers).toEqual({ 'X-BoLaGio-Correlation': 'corr-1' });
    expect(body.attachments[0]).toEqual({ filename: 'ticket-1.png', content: 'AAAA', content_id: 'ticket-1', content_type: 'image/png' });
    expect(body.to).toEqual(['guest@example.invalid']);
  });

  it('falls back to the configured Reply-To', async () => {
    const { impl, calls } = fakeFetch(200, { id: 'em_1' });
    await sendViaResend(CONFIG, MAIL, impl);
    expect(JSON.parse(String(calls[0].init.body)).reply_to).toBe('team@example.invalid');
  });

  it('treats 2xx as accepted only — not delivered — and tolerates a missing id', async () => {
    const { impl } = fakeFetch(202, {});
    expect(await sendViaResend(CONFIG, MAIL, impl)).toEqual({ accepted: true, providerMessageId: null });
  });

  it('strips CR/LF from subject, idempotency key and correlation id', async () => {
    const { impl, calls } = fakeFetch(200, { id: 'em_1' });
    await sendViaResend(CONFIG, { ...MAIL, subject: 'a\r\nBcc: x@evil.example', idempotencyKey: 'k\r\nX: y', correlationId: 'c\nd' }, impl);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.subject).not.toMatch(/[\r\n]/);
    expect((calls[0].init.headers as Record<string, string>)['idempotency-key']).not.toMatch(/[\r\n]/);
    expect(body.headers['X-BoLaGio-Correlation']).not.toMatch(/[\r\n]/);
  });

  it('sanitises tag values to the provider charset', async () => {
    const { impl, calls } = fakeFetch(200, { id: 'em_1' });
    await sendViaResend(CONFIG, { ...MAIL, tags: { kind: 'a b/ä' } }, impl);
    expect(JSON.parse(String(calls[0].init.body)).tags[0]).toEqual({ name: 'kind', value: 'a_b__' });
  });

  it('classifies failures: retry for 429/5xx/401/403/network, not for 4xx validation', async () => {
    expect(await sendViaResend(CONFIG, MAIL, fakeFetch(429).impl)).toEqual({ accepted: false, reason: 'http_429', retry: true });
    expect(await sendViaResend(CONFIG, MAIL, fakeFetch(503).impl)).toEqual({ accepted: false, reason: 'http_503', retry: true });
    expect(await sendViaResend(CONFIG, MAIL, fakeFetch(401).impl)).toEqual({ accepted: false, reason: 'http_401', retry: true });
    expect(await sendViaResend(CONFIG, MAIL, fakeFetch(422).impl)).toEqual({ accepted: false, reason: 'http_422', retry: false });
    const throwing = (async () => { throw new Error('ECONNRESET'); }) as unknown as typeof fetch;
    expect(await sendViaResend(CONFIG, MAIL, throwing)).toEqual({ accepted: false, reason: 'network', retry: true });
  });

  it('sends nothing when disabled, unconfigured or the recipient is outside the allowlist', async () => {
    const { impl, calls } = fakeFetch(200, { id: 'em_1' });
    expect(await sendViaResend({ ...CONFIG, transport: 'disabled' }, MAIL, impl)).toEqual({ accepted: false, reason: 'transport_disabled', retry: true });
    expect(await sendViaResend({ ...CONFIG, resendApiKey: undefined }, MAIL, impl)).toEqual({ accepted: false, reason: 'transport_not_configured', retry: true });
    expect(await sendViaResend({ ...CONFIG, allowedRecipients: ['@bolagio.test'] }, MAIL, impl)).toEqual({ accepted: false, reason: 'recipient_not_allowed', retry: false });
    expect(calls).toHaveLength(0);
  });

  it('uses the simulator URL on the local stack', async () => {
    const { impl, calls } = fakeFetch(200, { id: 'em_1' });
    await sendViaResend({ ...CONFIG, simulatorUrl: 'http://127.0.0.1:9999' }, MAIL, impl);
    expect(calls[0].url).toBe('http://127.0.0.1:9999/emails');
  });
});

describe('recipientAllowed', () => {
  it('matches exact addresses and @domain entries, case-insensitively, without subdomain wildcarding', () => {
    expect(recipientAllowed(null, 'any@where.example')).toBe(true);
    expect(recipientAllowed(['a@x.example'], 'A@X.example')).toBe(true);
    expect(recipientAllowed(['@x.example'], 'b@x.example')).toBe(true);
    expect(recipientAllowed(['@x.example'], 'b@sub.x.example')).toBe(false);
    expect(recipientAllowed(['@x.example'], 'b@x.example.evil')).toBe(false);
    expect(recipientAllowed(['@x.example'], 'not-an-address')).toBe(false);
  });
});

describe('coreEmailConfig', () => {
  const secret = ['whsec', 'AAAABBBBCCCCDDDD'].join('_');

  it('is disabled by default and production is unrestricted', () => {
    const c = coreEmailConfig({ APP_ENV: 'production' });
    expect(c.transport.transport).toBe('disabled');
    expect(c.transport.allowedRecipients).toBeNull();
    expect(c.refusals).toEqual([]);
  });

  it('refuses Resend outside production without an allowlist', () => {
    const c = coreEmailConfig({ APP_ENV: 'staging', BOLAGIO_MAIL_TRANSPORT: 'resend', RESEND_API_KEY: KEY });
    expect(c.transport.transport).toBe('disabled');
    expect(c.refusals.join()).toMatch(/BOLAGIO_MAIL_ALLOWED_RECIPIENTS/);
  });

  it('applies the allowlist outside production', () => {
    const c = coreEmailConfig({ APP_ENV: 'staging', BOLAGIO_MAIL_TRANSPORT: 'resend', RESEND_API_KEY: KEY, BOLAGIO_MAIL_ALLOWED_RECIPIENTS: 'Team@Example.invalid, @bolagio.test, junk' });
    expect(c.transport.transport).toBe('resend');
    expect(c.transport.allowedRecipients).toEqual(['team@example.invalid', '@bolagio.test']);
  });

  it('refuses an allowlist in production (it would silently drop guest mail)', () => {
    const c = coreEmailConfig({ APP_ENV: 'production', BOLAGIO_MAIL_TRANSPORT: 'resend', RESEND_API_KEY: KEY, BOLAGIO_MAIL_ALLOWED_RECIPIENTS: '@x.example' });
    expect(c.transport.transport).toBe('disabled');
  });

  it('refuses a key or webhook secret shared with the Atelier — and never echoes values', () => {
    const c = coreEmailConfig({
      APP_ENV: 'production',
      BOLAGIO_MAIL_TRANSPORT: 'resend',
      RESEND_API_KEY: KEY,
      ATELIER_RESEND_API_KEY: KEY,
      RESEND_WEBHOOK_SECRET: secret,
      ATELIER_RESEND_WEBHOOK_SECRET: secret,
    });
    expect(c.transport.transport).toBe('disabled');
    expect(c.webhookSecret).toBeUndefined();
    expect(c.refusals).toHaveLength(2);
    expect(c.refusals.join()).not.toContain(KEY);
    expect(c.refusals.join()).not.toContain(secret);
  });

  it('passes a distinct webhook secret through', () => {
    expect(coreEmailConfig({ RESEND_WEBHOOK_SECRET: secret }).webhookSecret).toBe(secret);
  });
});
