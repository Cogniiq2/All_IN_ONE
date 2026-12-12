import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { renderEnquiry as renderUntyped, KINDS } from '../n8n/website-enquiry/render.mjs';
import { buildWorkflow, WEBHOOK_PATH, RECIPIENT } from '../n8n/website-enquiry/build.mjs';
import { ENQUIRY_KINDS, WEBSITE_ENQUIRY_SCHEMA } from '@/lib/enquiry/website';

const CONFIG = { recipient: RECIPIENT, mailbox: RECIPIENT };
const NOW = new Date('2026-12-12T09:30:00Z');
// render.mjs is plain JavaScript (it runs inside an n8n Code node); its inferred return type is
// a union the assertions below narrow at runtime instead.
const renderEnquiry = (body: unknown, config: typeof CONFIG, now: Date) =>
  renderUntyped(body, config, now) as any; // eslint-disable-line @typescript-eslint/no-explicit-any

const payload = (over: Record<string, unknown> = {}) => ({
  schema: WEBSITE_ENQUIRY_SCHEMA,
  id: '3f1b6a3c-1d2e-4f5a-8b9c-0d1e2f3a4b5c',
  kind: 'booking-request',
  receivedAt: '2026-12-12T09:29:00.000Z',
  environment: 'staging',
  test: true,
  dedupeKey: 'ab'.repeat(32),
  locale: 'de',
  contact: { name: 'Ada Lovelace', email: 'ada@example.com', phone: '+49 921 1234567', message: 'Ankunft spät.\nGeht das?' },
  residence: { slug: 'schulstrasse-i', name: 'Schulstraße I', nameEn: 'Schulstrasse I', kind: 'apartment', status: 'available' },
  stay: { arrival: '2027-03-12', departure: '2027-03-15', nights: 3, guests: 2, bedroomPackage: 'two_bedroom' },
  tenancy: null,
  payment: { preferredMethod: 'card', captured: false },
  source: 'website-booking',
  ...over,
});

describe('n8n render — the Code node', () => {
  it('knows exactly the website kinds', () => {
    expect(Object.keys(KINDS).sort()).toEqual([...ENQUIRY_KINDS].sort());
  });

  for (const kind of ENQUIRY_KINDS) {
    it(`renders ${kind} with an enquiry-specific subject`, () => {
      const out = renderEnquiry(payload({ kind }), CONFIG, NOW);
      expect(out.valid).toBe(true);
      expect(out.graph.message.subject.startsWith(`[TEST] ${KINDS[kind].label}`)).toBe(true);
      expect(out.graph.message.toRecipients).toEqual([{ emailAddress: { address: RECIPIENT } }]);
      expect(out.graph.message.body.contentType).toBe('HTML');
    });
  }

  it('is live only for production with test === false', () => {
    expect(renderEnquiry(payload({ environment: 'production', test: false }), CONFIG, NOW).graph.message.subject.startsWith('Buchungsanfrage')).toBe(true);
    expect(renderEnquiry(payload({ environment: 'production', test: true }), CONFIG, NOW).test).toBe(true);
    expect(renderEnquiry(payload({ environment: 'staging', test: false }), CONFIG, NOW).test).toBe(true);
  });

  it('carries every relevant fact, readable, and replies go to the guest', () => {
    const out = renderEnquiry(payload(), CONFIG, NOW);
    const html = out.graph.message.body.content;
    for (const s of ['Ada Lovelace', 'ada@example.com', 'Schulstraße I', '12.03.2027 bis 15.03.2027', '3 Nächte', '2 Schlafzimmer', 'Kreditkarte', 'Ankunft spät.<br>Geht das?', out.id]) expect(html).toContain(s);
    expect(out.graph.message.replyTo).toEqual([{ emailAddress: { address: 'ada@example.com', name: 'Ada Lovelace' } }]);
    expect(out.graphUrl).toBe('https://graph.microsoft.com/v1.0/users/info%40bolagio-residences.de/sendMail');
    expect(renderEnquiry(payload(), { ...CONFIG, mailbox: 'me' }, NOW).graphUrl).toBe('https://graph.microsoft.com/v1.0/me/sendMail');
  });

  it('marks an English enquiry for an English reply', () => {
    const out = renderEnquiry(payload({ locale: 'en', contact: { name: 'Tom', email: 't@example.com', locale: 'en' } }), CONFIG, NOW);
    expect(out.graph.message.subject.endsWith(' · EN')).toBe(true);
    expect(out.graph.message.body.content).toContain('bitte auf Englisch antworten');
  });

  it('renders tenancy facts for rental, business and appointment requests', () => {
    const html = renderEnquiry(
      payload({
        kind: 'business-enquiry',
        stay: null,
        payment: null,
        residence: { slug: 'x', name: 'Gewerbefläche Schulstraße', kind: 'commercial' },
        tenancy: { interest: 'long-term-commercial', partyType: 'company', company: 'Muster GmbH', desiredStart: '2027-04-01', timing: 'asap', expectedDuration: 'over-2-years', request: 'consultation' },
      }),
      CONFIG,
      NOW
    ).graph.message.body.content;
    for (const s of ['Gewerbe, langfristig', 'Unternehmen', 'Muster GmbH', '01.04.2027', 'So bald wie möglich', 'Über 2 Jahre', 'Beratungsgespräch', 'Fläche']) expect(html).toContain(s);
  });

  it('escapes everything the guest wrote', () => {
    const out = renderEnquiry(
      payload({ contact: { name: '<img src=x onerror=alert(1)>', email: 'a"b@example.com', message: '<script>alert(1)</script>' } }),
      CONFIG,
      NOW
    );
    const html = out.graph.message.body.content;
    expect(html).not.toMatch(/<script>|<img src=x/);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('a&quot;b@example.com');
  });

  it('refuses what the website would never send', () => {
    expect(renderEnquiry(null, CONFIG, NOW)).toMatchObject({ valid: false, error: 'body' });
    expect(renderEnquiry(payload({ schema: 'galerie-26.enquiry.v2' }), CONFIG, NOW)).toMatchObject({ valid: false, error: 'schema' });
    expect(renderEnquiry(payload({ id: 'nope' }), CONFIG, NOW)).toMatchObject({ valid: false, error: 'id' });
    expect(renderEnquiry(payload({ kind: 'gallery-enquiry' }), CONFIG, NOW)).toMatchObject({ valid: false, error: 'kind' });
    expect(renderEnquiry(payload({ contact: { name: 'Ada', email: 'x' } }), CONFIG, NOW)).toMatchObject({ valid: false, error: 'email' });
  });

  it('keeps no personal data in the Data Table record', () => {
    const { record } = renderEnquiry(payload(), CONFIG, NOW);
    expect(Object.keys(record).sort()).toEqual(['dedupe_key', 'enquiry_id', 'environment', 'kind', 'received_at']);
    expect(JSON.stringify(record)).not.toMatch(/ada|Lovelace|921/i);
  });
});

describe('n8n workflow — bolagio-website-enquiry.json', () => {
  const wf = buildWorkflow();
  // Node parameters differ per node type; the generator is untyped JavaScript.
  type AnyNode = { name: string; type: string; parameters: Record<string, any>; [key: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const node = (name: string): AnyNode => (wf.nodes as AnyNode[]).find((n) => n.name === name)!;

  it('is a Header-Auth webhook that answers through Respond nodes only', () => {
    expect(node('Website enquiry').parameters).toMatchObject({ httpMethod: 'POST', path: WEBHOOK_PATH, authentication: 'headerAuth', responseMode: 'responseNode' });
  });

  it('answers success only after Microsoft Graph accepted the message', () => {
    expect(wf.connections['Send via Microsoft Graph'].main[0][0].node).toBe('Record enquiry');
    expect(wf.connections['Send via Microsoft Graph'].main[1][0].node).toBe('Respond 502 not sent');
    expect(wf.connections['Record enquiry'].main[0][0].node).toBe('Respond 200 accepted');
    expect(node('Send via Microsoft Graph').onError).toBe('continueErrorOutput');
    expect(node('Respond 502 not sent').parameters.options.responseCode).toBe(502);
    expect(node('Respond 200 accepted').parameters.responseBody).toContain('accepted: true');
  });

  it('checks for an earlier delivery by id or content before sending', () => {
    expect(wf.connections['Valid?'].main[0][0].node).toBe('Find earlier');
    expect(node('Find earlier').parameters.matchType).toBe('anyCondition');
    expect(wf.connections['Already processed?'].main[0][0].node).toBe('Respond 200 duplicate');
    expect(wf.connections['Already processed?'].main[1][0].node).toBe('Send via Microsoft Graph');
  });

  it('does not keep successful executions (no guest data in the log)', () => {
    expect(wf.settings.saveDataSuccessExecution).toBe('none');
  });

  it('the embedded Code node is render.mjs and runs as n8n runs it', () => {
    const code = node('Validate & render').parameters.jsCode as string;
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const run = new Function('$input', code) as (i: unknown) => [{ json: { valid: boolean; graph: { message: { subject: string } } } }];
    const out = run({ first: () => ({ json: { body: payload({ kind: 'message', stay: null, payment: null }) } }) })[0].json;
    expect(out.valid).toBe(true);
    expect(out.graph.message.subject.startsWith('[TEST] Nachricht')).toBe(true);
  });

  it('the committed JSON is current', () => {
    expect(() => execFileSync('node', ['n8n/website-enquiry/build.mjs', '--check'], { stdio: 'pipe' })).not.toThrow();
  });
});
