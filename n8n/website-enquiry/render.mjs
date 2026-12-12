/**
 * BoLaGio website enquiry — validation and e-mail rendering for the n8n Code node.
 *
 * This file is the single source of the Code node "Validate & render" in
 * n8n/website-enquiry/bolagio-website-enquiry.json (embedded by build.mjs) and is
 * unit-tested in tests/website-enquiry-n8n.test.ts. Plain JavaScript, no imports:
 * it runs in n8n's Code node sandbox.
 *
 * renderEnquiry(body, config, now) → {
 *   valid, error, id, dedupeKey, kind, environment, test,
 *   graphUrl, graph,            // the Microsoft Graph sendMail request
 *   record                      // the Data Table row (no personal data)
 * }
 *
 * A notification is "live" only for environment "production" AND test === false;
 * everything else is a test: subject prefixed [TEST], banner in the message.
 * Nothing is ever sent to the guest — the only recipient is config.recipient.
 */

const SCHEMA = 'bolagio.website-enquiry.v1';

const KINDS = {
  'booking-request': { label: 'Buchungsanfrage', intro: 'Ein Gast bittet um eine Buchung. Es ist noch nichts reserviert und nichts bezahlt: bitte die Verfügbarkeit prüfen und dem Gast antworten.' },
  waitlist: { label: 'Vormerkung', intro: 'Ein Interessent möchte informiert werden, sobald die Residenz buchbar ist.' },
  'stay-enquiry': { label: 'Verfügbarkeitsanfrage', intro: 'Anfrage zur Verfügbarkeit eines Aufenthalts.' },
  'rental-enquiry': { label: 'Mietanfrage', intro: 'Anfrage zur langfristigen Miete (privat).' },
  'business-enquiry': { label: 'Gewerbliche Anfrage', intro: 'Anfrage eines Unternehmens oder für eine gewerbliche Fläche.' },
  'appointment-request': { label: 'Terminanfrage', intro: 'Bitte um einen Termin (Beratung oder Besichtigung). Es ist noch kein Termin vereinbart.' },
  message: { label: 'Nachricht', intro: 'Allgemeine Frage über das Kontaktformular.' },
};

const VALUES = {
  interest: { 'long-term-residential': 'Wohnen, langfristig', 'long-term-commercial': 'Gewerbe, langfristig' },
  partyType: { private: 'Privatperson', company: 'Unternehmen' },
  expectedDuration: { undecided: 'Noch offen', 'under-1-year': 'Bis 1 Jahr', '1-2-years': '1–2 Jahre', 'over-2-years': 'Über 2 Jahre' },
  request: { consultation: 'Beratungsgespräch', viewing: 'Besichtigung', information: 'Informationen', appointment: 'Termin (Beratung oder Besichtigung)' },
  timing: { asap: 'So bald wie möglich', '3-months': 'In den nächsten drei Monaten', '6-months': 'In den nächsten sechs Monaten', flexible: 'Zeitlich flexibel' },
  bedroomPackage: { one_bedroom: '1 Schlafzimmer', two_bedroom: '2 Schlafzimmer' },
  preferredMethod: { paypal: 'PayPal', card: 'Kreditkarte', transfer: 'Überweisung' },
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function str(v, max) {
  if (typeof v !== 'string') return '';
  let out = '';
  for (const ch of v) {
    const c = ch.codePointAt(0);
    // Drop C0/C1 controls (except line feed and tab), zero-width and bidi-override characters.
    if ((c < 32 && c !== 10 && c !== 9) || (c >= 127 && c <= 159) || (c >= 0x200b && c <= 0x200f) || c === 0x2028 || c === 0x2029 || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) continue;
    out += ch;
  }
  return out.trim().slice(0, max);
}
const oneLine = (v, max) => str(v, max).replace(/\s+/g, ' ');

function esc(v) {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function label(group, v) {
  const s = oneLine(v, 60);
  if (!s) return '';
  return (VALUES[group] && VALUES[group][s]) || s;
}

function date(v) {
  const s = oneLine(v, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}` : '';
}

function nightsBetween(a, b) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a || '') || !/^\d{4}-\d{2}-\d{2}$/.test(b || '')) return null;
  const n = Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
  return n > 0 && n <= 365 ? n : null;
}

function berlin(iso) {
  try {
    return new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' });
  } catch (e) {
    return String(iso);
  }
}

function invalid(error, id) {
  return { valid: false, error, id: typeof id === 'string' && ID.test(id) ? id : null };
}

function renderEnquiry(body, config, now) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  if (!b) return invalid('body');
  if (b.schema !== SCHEMA) return invalid('schema', b.id);
  if (typeof b.id !== 'string' || !ID.test(b.id)) return invalid('id');
  const kind = typeof b.kind === 'string' && Object.prototype.hasOwnProperty.call(KINDS, b.kind) ? b.kind : null;
  if (!kind) return invalid('kind', b.id);
  const c = b.contact && typeof b.contact === 'object' ? b.contact : {};
  const name = oneLine(c.name, 120);
  const email = oneLine(c.email, 254);
  if (name.length < 2) return invalid('name', b.id);
  if (!EMAIL.test(email)) return invalid('email', b.id);
  const dedupeKey = /^[0-9a-f]{64}$/.test(b.dedupeKey || '') ? b.dedupeKey : b.id;

  const environment = oneLine(b.environment, 20) || 'unknown';
  const live = environment === 'production' && b.test === false;
  const test = !live;
  const locale = c.locale === 'en' || b.locale === 'en' ? 'en' : 'de';
  const k = KINDS[kind];

  const phone = oneLine(c.phone, 40);
  const phoneOk = /^[0-9+()/.\s-]{5,40}$/.test(phone);
  const message = str(c.message, 4000).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n');
  const r = b.residence && typeof b.residence === 'object' ? b.residence : null;
  const residence = r ? oneLine(r.name, 120) : '';
  const s = b.stay && typeof b.stay === 'object' ? b.stay : null;
  const t = b.tenancy && typeof b.tenancy === 'object' ? b.tenancy : null;
  const p = b.payment && typeof b.payment === 'object' ? b.payment : null;

  const arrival = s ? date(s.arrival) : '';
  const departure = s ? date(s.departure) : '';
  const nights = s ? (Number.isInteger(s.nights) ? s.nights : nightsBetween(s.arrival, s.departure)) : null;
  const guests = s && Number.isInteger(s.guests) ? s.guests : null;

  /* ── Rows: [label, value as HTML] — every value escaped here, once ── */
  const rows = [];
  const add = (l, v, html) => { if (v !== '' && v !== null && v !== undefined) rows.push([l, html !== undefined ? html : esc(v)]); };
  add('Name', name);
  add('E-Mail', email, `<a href="mailto:${esc(email)}" style="color:#7a5c3e;text-decoration:none;">${esc(email)}</a>`);
  if (phone) add('Telefon', phone, phoneOk ? `<a href="tel:${esc(phone.replace(/[^0-9+]/g, ''))}" style="color:#7a5c3e;text-decoration:none;">${esc(phone)}</a>` : esc(phone));
  add('Sprache', locale === 'en' ? 'Englisch – bitte auf Englisch antworten' : 'Deutsch');
  add(r && r.kind === 'commercial' ? 'Fläche' : 'Residenz', residence);
  if (arrival || departure) add('Zeitraum', `${arrival || '–'} bis ${departure || '–'}${nights ? ` · ${nights} ${nights === 1 ? 'Nacht' : 'Nächte'}` : ''}`);
  add('Gäste', guests);
  if (s) add('Schlafzimmer', label('bedroomPackage', s.bedroomPackage));
  if (p) add('Bevorzugte Zahlung', label('preferredMethod', p.preferredMethod) ? `${label('preferredMethod', p.preferredMethod)} (nur Wunsch – keine Zahlung erfolgt)` : '');
  if (t) {
    add('Interesse', label('interest', t.interest));
    add('Anfragende', label('partyType', t.partyType));
    add('Unternehmen', oneLine(t.company, 160));
    add('Gewünschter Beginn', date(t.desiredStart));
    add('Zeitrahmen', label('timing', t.timing));
    add('Mietdauer', label('expectedDuration', t.expectedDuration));
    add('Anliegen', label('request', t.request));
  }

  /* ── Subject ── */
  const dates = arrival && departure ? `${arrival}–${departure}` : '';
  const subject = [test ? `[TEST] ${k.label}` : k.label, residence, dates, name, locale === 'en' ? 'EN' : '']
    .filter(Boolean)
    .join(' · ')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 200);

  /* ── HTML ── */
  const received = berlin(typeof b.receivedAt === 'string' ? b.receivedAt : now.toISOString());
  const replySubject = encodeURIComponent(locale === 'en' ? 'Your enquiry at BoLaGio' : 'Ihre Anfrage bei BoLaGio');
  const rowsHtml = rows
    .map(([l, v]) => `<tr><td style="padding:10px 0;border-bottom:1px solid #ece6dc;width:170px;vertical-align:top;font:12px/1.5 Helvetica,Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#8a7f72;">${esc(l)}</td><td style="padding:10px 0;border-bottom:1px solid #ece6dc;vertical-align:top;font:15px/1.5 Helvetica,Arial,sans-serif;color:#1f1b16;">${v}</td></tr>`)
    .join('');
  const messageHtml = message
    ? `<tr><td style="padding:8px 40px 8px;"><div style="font:12px/1.5 Helvetica,Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#8a7f72;margin:0 0 8px;">Nachricht</div><div style="background:#f8f5f0;border-left:3px solid #b08d63;padding:16px 18px;font:15px/1.6 Helvetica,Arial,sans-serif;color:#1f1b16;">${esc(message).replace(/\n/g, '<br>')}</div></td></tr>`
    : '';
  const banner = test
    ? `<tr><td style="background:#efe6d6;padding:10px 40px;font:12px/1.5 Helvetica,Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#6b5434;">Test · ${esc(environment)} – keine echte Anfrage</td></tr>`
    : '';
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3efe8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3efe8;"><tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;">
<tr><td style="padding:28px 40px 20px;border-bottom:1px solid #ece6dc;"><div style="font:600 13px/1 Georgia,'Times New Roman',serif;letter-spacing:.32em;text-transform:uppercase;color:#1f1b16;">BoLaGio</div><div style="font:11px/1.6 Helvetica,Arial,sans-serif;letter-spacing:.18em;text-transform:uppercase;color:#8a7f72;margin-top:6px;">Residences · Bayreuth</div></td></tr>
${banner}
<tr><td style="padding:32px 40px 8px;"><div style="font:12px/1.5 Helvetica,Arial,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#b08d63;">${esc(k.label)}</div><h1 style="margin:8px 0 12px;font:400 26px/1.25 Georgia,'Times New Roman',serif;color:#1f1b16;">${esc(name)}${residence ? ` · ${esc(residence)}` : ''}</h1><p style="margin:0;font:15px/1.6 Helvetica,Arial,sans-serif;color:#4a4238;">${esc(k.intro)}</p></td></tr>
<tr><td style="padding:16px 40px 8px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table></td></tr>
${messageHtml}
<tr><td style="padding:24px 40px 32px;"><a href="mailto:${esc(email)}?subject=${replySubject}" style="display:inline-block;background:#1f1b16;color:#ffffff;text-decoration:none;font:13px/1 Helvetica,Arial,sans-serif;letter-spacing:.12em;text-transform:uppercase;padding:14px 22px;">${locale === 'en' ? 'Antworten (auf Englisch)' : 'Antworten'}</a></td></tr>
<tr><td style="padding:16px 40px 24px;border-top:1px solid #ece6dc;font:12px/1.6 Helvetica,Arial,sans-serif;color:#8a7f72;">Eingang ${esc(received)} · Referenz ${esc(b.id)}<br>Umgebung ${esc(environment)}${b.source ? ` · Quelle ${esc(oneLine(b.source, 60))}` : ''} · bolagio-residences.de</td></tr>
</table></td></tr></table></body></html>`;

  const recipient = config.recipient;
  return {
    valid: true,
    error: null,
    id: b.id,
    dedupeKey,
    kind,
    environment,
    test,
    graphUrl: config.mailbox === 'me'
      ? 'https://graph.microsoft.com/v1.0/me/sendMail'
      : `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(config.mailbox)}/sendMail`,
    graph: {
      message: {
        subject,
        body: { contentType: 'HTML', content: html },
        toRecipients: [{ emailAddress: { address: recipient } }],
        replyTo: [{ emailAddress: { address: email, name } }],
      },
      saveToSentItems: true,
    },
    record: { enquiry_id: b.id, dedupe_key: dedupeKey, kind, environment, received_at: typeof b.receivedAt === 'string' ? b.receivedAt.slice(0, 40) : now.toISOString() },
  };
}

export { renderEnquiry, SCHEMA, KINDS };
