/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE EMAIL LAYOUT — one function for every division.
 *
 *   renderEmail(spec) → { html, text }
 *
 * The spec is data: a headline, an optional greeting, a list of blocks and
 * the reason the recipient gets this email. The layout turns it into
 *
 *   html  table layout ≤ 600 px, inline styles, role="presentation",
 *         MSO conditionals, color-scheme meta + dark overrides, hidden
 *         preheader, lang, one <h1>, the white wordmark on the ink band,
 *         the division line, the legal footer with the per-email reason;
 *   text  the same content as structured plain text: every fact, every
 *         link, every ticket code. Never "subject only".
 *
 * Every dynamic value is escaped here, once — templates pass plain strings.
 * Links are allow-listed by scheme (https, mailto, tel); a value that is not
 * a safe link is rendered as text. No tracking pixel, no click rewriting.
 *
 * Design: docs/platform-audit/05-communications.md §5.2 and the approved
 * concepts in docs/platform-audit/email-concepts/. Pure; import-safe.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { SITE_URL, contact } from '@/lib/content/brand';
import { COMPANY } from '@/lib/legal/company';
import { DIVISION_LABEL, EMAIL_COPY, pick, type EmailDivision, type EmailLocale } from './content';
import { EMAIL_LINKS } from './links';
import { EMAIL_COLORS as C, EMAIL_FONTS as F, EMAIL_LAYOUT as L, GALERIE_COLORS, accentFor, panelFor } from './tokens';

/* ── The spec ────────────────────────────────────────────────────────────── */

/** Inline rich text: plain strings, links, emphasis. Escaped by the layout. */
export type RichPart = string | { text: string; href: string } | { strong: string } | { muted: string };
export type Rich = string | RichPart[];

export interface FactRow {
  label: string;
  value: string;
  /** A second, quieter line (e.g. the theme under the title, the street under the venue). */
  detail?: string;
  /** The previous value, for a change notice: shown struck through as "bisher …". */
  previous?: string;
  mono?: boolean;
}

export interface EmailAction {
  label: string;
  href: string;
}

export interface EmailTicketImage {
  /** "Ticket 1 von 2". */
  label: string;
  code: string;
  /** `cid:…` for a real email (inline attachment); a data URI only in previews. */
  src: string;
  alt: string;
}

export type EmailBlock =
  | { type: 'facts'; label?: string; rows: FactRow[]; footnote?: string }
  | { type: 'section'; label?: string; body?: Rich[]; list?: string[] }
  | { type: 'tickets'; label?: string; intro?: string; tickets: EmailTicketImage[] }
  | { type: 'actions'; primary?: EmailAction; secondary?: EmailAction }
  | { type: 'note'; body: Rich; tone?: 'muted' | 'notice' }
  | { type: 'divider' };

export interface EmailSpec {
  locale: EmailLocale;
  division: EmailDivision;
  /** Inbox preview text; ≤ 90 characters (longer is shortened). */
  preheader: string;
  headline: string;
  greeting?: string;
  blocks: EmailBlock[];
  /** Why the recipient receives this email (one or more sentences, in order). */
  footerReason: string | string[];
  /** Help line above the footer. Default: reply + phone for guests; none for Control. */
  help?: 'phone' | 'reply' | 'none';
  /** Labels a preview or a test send above the card. Real guest mail leaves it unset. */
  banner?: string;
  /** Document <title>; defaults to the headline. */
  title?: string;
  /** Base for absolute links (privacy, imprint, logo). Default SITE_URL. */
  siteUrl?: string;
}

export interface RenderedLayout {
  html: string;
  text: string;
}

/* ── Escaping and links ──────────────────────────────────────────────────── */

export function esc(value: string | number): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only https, mailto and tel become links. Anything else (javascript:, data:, relative) is refused. */
export function safeHref(href: string): string | null {
  const h = href.trim();
  if (/^https:\/\/[^\s"'<>]+$/i.test(h)) return h;
  if (/^mailto:[^\s"'<>]+$/i.test(h)) return h;
  if (/^tel:\+?[0-9]+$/i.test(h)) return h;
  return null;
}

/** Ticket images: inline attachments, or (previews only) a PNG/SVG data URI. */
function safeImageSrc(src: string): string | null {
  const s = src.trim();
  if (/^cid:[A-Za-z0-9._@-]+$/.test(s)) return s;
  if (/^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
  if (/^https:\/\/[^\s"'<>]+$/i.test(s)) return s;
  return null;
}

function parts(rich: Rich): RichPart[] {
  return typeof rich === 'string' ? [rich] : rich;
}

/* ── HTML pieces ─────────────────────────────────────────────────────────── */

interface Ctx {
  accent: string;
  panel: string;
  division: EmailDivision;
}

const body = (size = 16, line = 26, weight = 400) => `font:${weight} ${size}px/${line}px ${F.body}`;

function richHtml(rich: Rich, ctx: Ctx): string {
  return parts(rich)
    .map((p) => {
      if (typeof p === 'string') return esc(p);
      if ('href' in p) {
        const href = safeHref(p.href);
        return href ? `<a href="${esc(href)}" class="lnk" style="color:${ctx.accent};text-decoration:underline;">${esc(p.text)}</a>` : esc(p.text);
      }
      if ('strong' in p) return `<strong style="font-weight:600;">${esc(p.strong)}</strong>`;
      return `<span class="mut" style="color:${C.muted};">${esc(p.muted)}</span>`;
    })
    .join('');
}

function label(text: string, ctx: Ctx): string {
  return `<p class="lbl" style="margin:0 0 6px;${body(11, 16, 600)};letter-spacing:.12em;text-transform:uppercase;color:${ctx.accent};">${esc(text)}</p>`;
}

function row(inner: string, padding = `0 ${L.gutter}px 26px`): string {
  return `<tr><td class="px" style="padding:${padding};">${inner}</td></tr>`;
}

function factsHtml(block: Extract<EmailBlock, { type: 'facts' }>, ctx: Ctx, de: boolean): string {
  const rows = block.rows
    .map((r, i) => {
      const last = i === block.rows.length - 1;
      const rule = last ? '' : `border-bottom:1px solid ${C.hairline};`;
      const value = r.mono ? `<span style="font-family:${F.mono};letter-spacing:.02em;">${esc(r.value)}</span>` : esc(r.value);
      const detail = r.detail ? `<br><span class="mut" style="color:${C.muted};font-weight:400;">${esc(r.detail)}</span>` : '';
      const previous = r.previous
        ? `<br><span class="mut" style="color:${C.muted};font-weight:400;">${de ? 'bisher' : 'previously'} <span style="text-decoration:line-through;">${esc(r.previous)}</span></span>`
        : '';
      return `<tr><td class="mut" style="padding:9px 12px 9px 0;${rule}${body(13, 20)};color:${C.muted};width:38%;vertical-align:top;">${esc(r.label)}</td><td class="fv" style="padding:9px 0;${rule}${body(15, 22, 500)};color:${C.ink};vertical-align:top;">${value}${detail}${previous}</td></tr>`;
    })
    .join('');
  const footnote = block.footnote ? `<p class="mut" style="margin:10px 0 0;${body(12, 18)};color:${C.muted};">${esc(block.footnote)}</p>` : '';
  return row(
    `${block.label ? label(block.label, ctx) : ''}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="fact" style="background:${ctx.panel};border-radius:${L.radiusSm}px;"><tr><td style="padding:12px 22px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></td></tr></table>${footnote}`,
    `8px ${L.gutter}px 26px`,
  );
}

function sectionHtml(block: Extract<EmailBlock, { type: 'section' }>, ctx: Ctx): string {
  const paragraphs = (block.body ?? [])
    .map((p, i, all) => `<p style="margin:0 0 ${i === all.length - 1 && !block.list?.length ? 0 : 12}px;${body()};color:${C.ink};">${richHtml(p, ctx)}</p>`)
    .join('');
  const list = block.list?.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0">${block.list
        .map((item) => `<tr><td style="padding:0 10px 4px 0;vertical-align:top;${body()};color:${ctx.accent};">–</td><td style="padding:0 0 4px;${body()};color:${C.ink};">${esc(item)}</td></tr>`)
        .join('')}</table>`
    : '';
  return row(`${block.label ? label(block.label, ctx) : ''}${paragraphs}${list}`);
}

function ticketsHtml(block: Extract<EmailBlock, { type: 'tickets' }>, ctx: Ctx): string {
  const cell = (t: EmailTicketImage | undefined, side: 'l' | 'r') => {
    if (!t) return `<td width="50%" class="qr" style="padding:0 0 12px;">&nbsp;</td>`;
    const src = safeImageSrc(t.src);
    const image = src
      ? `<img src="${esc(src)}" width="${L.qrSize}" height="${L.qrSize}" alt="${esc(t.alt)}" style="display:block;border:0;width:${L.qrSize}px;height:${L.qrSize}px;">`
      : `<p style="margin:0;${body(13, 20)};color:${C.muted};">${esc(t.alt)}</p>`;
    return `<td width="50%" class="qr" align="center" style="padding:0 ${side === 'l' ? 6 : 0}px 12px ${side === 'r' ? 6 : 0}px;vertical-align:top;"><table role="presentation" cellpadding="0" cellspacing="0" style="border:1px solid ${C.hairline};border-radius:${L.radiusSm}px;background:${C.qrPaper};"><tr><td align="center" style="padding:16px;">${image}<p style="margin:10px 0 0;${body(11, 16, 600)};letter-spacing:.12em;text-transform:uppercase;color:${C.muted};">${esc(t.label)}</p><p style="margin:2px 0 0;font:400 11px/16px ${F.mono};color:${C.muted};">${esc(t.code)}</p></td></tr></table></td>`;
  };
  let grid = '';
  for (let i = 0; i < block.tickets.length; i += 2) {
    grid += `<tr>${cell(block.tickets[i], 'l')}${cell(block.tickets[i + 1], 'r')}</tr>`;
  }
  const intro = block.intro ? `<p style="margin:0 0 18px;${body()};color:${C.ink};">${esc(block.intro)}</p>` : '';
  return row(`${block.label ? label(block.label, ctx) : ''}${intro}<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${grid}</table>`, `0 ${L.gutter}px 14px`);
}

function actionsHtml(block: Extract<EmailBlock, { type: 'actions' }>, ctx: Ctx): string {
  const primaryHref = block.primary ? safeHref(block.primary.href) : null;
  const secondaryHref = block.secondary ? safeHref(block.secondary.href) : null;
  if (!primaryHref && !secondaryHref) return '';
  const primary =
    block.primary && primaryHref
      ? `<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" style="display:inline-table;"><tr><td style="border:1px solid ${C.ink};padding:12px 22px;"><![endif]--><a href="${esc(primaryHref)}" class="btn" style="display:inline-block;padding:12px 22px;border:1px solid ${C.ink};border-radius:${L.radiusSm}px;${body(14, 20, 600)};color:${C.ink};text-decoration:none;letter-spacing:.02em;mso-padding-alt:0;">${esc(block.primary.label)}</a><!--[if mso]></td></tr></table><![endif]-->`
      : '';
  const secondary =
    block.secondary && secondaryHref
      ? `${primary ? '&nbsp;&nbsp;&nbsp;' : ''}<a href="${esc(secondaryHref)}" class="lnk" style="${body(14, 20, 500)};color:${ctx.accent};text-decoration:underline;white-space:nowrap;">${esc(block.secondary.label)}</a>`
      : '';
  return row(`${primary}${secondary}`, `10px ${L.gutter}px 30px`);
}

function noteHtml(block: Extract<EmailBlock, { type: 'note' }>, ctx: Ctx): string {
  if (block.tone === 'notice') {
    return row(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-left:2px solid ${ctx.accent};padding:4px 0 4px 16px;${body(15, 24)};color:${C.ink};">${richHtml(block.body, ctx)}</td></tr></table>`,
    );
  }
  return row(`<p class="mut" style="margin:0;${body(13, 20)};color:${C.muted};">${richHtml(block.body, ctx)}</p>`);
}

function blockHtml(block: EmailBlock, ctx: Ctx, de: boolean): string {
  switch (block.type) {
    case 'facts':
      return block.rows.length ? factsHtml(block, ctx, de) : '';
    case 'section':
      return (block.body?.length ?? 0) + (block.list?.length ?? 0) > 0 ? sectionHtml(block, ctx) : '';
    case 'tickets':
      return block.tickets.length ? ticketsHtml(block, ctx) : '';
    case 'actions':
      return actionsHtml(block, ctx);
    case 'note':
      return noteHtml(block, ctx);
    case 'divider':
      return row(`<div style="height:1px;line-height:1px;font-size:1px;background:${C.hairline};">&nbsp;</div>`);
  }
}

/* ── Footer facts ────────────────────────────────────────────────────────── */

function companyLine(): string {
  return [COMPANY.legalName, COMPANY.street, [COMPANY.postalCode, COMPANY.city].filter(Boolean).join(' ')].filter((v): v is string => Boolean(v)).join(' · ');
}

/** § 35a GmbHG line: seat, register, management — only facts the company file holds. */
function registerLine(l: EmailLocale): string {
  const bits: string[] = [];
  if (COMPANY.city) bits.push(`${pick(EMAIL_COPY.register.seat, l)} ${COMPANY.city}`);
  if (COMPANY.registerCourt && COMPANY.registerNumber) bits.push(`${COMPANY.registerCourt} ${COMPANY.registerNumber}`);
  if (COMPANY.managingDirectors?.length) bits.push(`${pick(EMAIL_COPY.register.management, l)}: ${COMPANY.managingDirectors.join(', ')}`);
  return bits.join(' · ');
}

function helpText(spec: EmailSpec): Rich | null {
  const mode = spec.help ?? (spec.division === 'control' ? 'none' : 'phone');
  if (mode === 'none') return null;
  if (mode === 'phone' && contact.phone) {
    const sentence = pick(EMAIL_COPY.help.withPhone(contact.phone), spec.locale);
    const at = sentence.lastIndexOf(contact.phone);
    const tel = `tel:${contact.phone.replace(/[^0-9+]/g, '')}`;
    return [sentence.slice(0, at), { text: contact.phone, href: tel }, sentence.slice(at + contact.phone.length)];
  }
  return pick(EMAIL_COPY.help.replyOnly, spec.locale);
}

function preheaderOf(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= 90 ? t : `${t.slice(0, 89).trimEnd()}…`;
}

/* ── renderEmail ─────────────────────────────────────────────────────────── */

export function renderEmail(spec: EmailSpec): RenderedLayout {
  return { html: renderHtml(spec), text: renderText(spec) };
}

function renderHtml(spec: EmailSpec): string {
  const l = spec.locale;
  const de = l === 'de';
  const ctx: Ctx = { accent: accentFor(spec.division), panel: panelFor(spec.division), division: spec.division };
  const base = spec.siteUrl ?? SITE_URL;
  const galerie = spec.division === 'galerie';
  const band = galerie ? GALERIE_COLORS.ink : C.band;
  const divisionLabel = pick(DIVISION_LABEL[spec.division], l);
  const dot = galerie
    ? `<span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${GALERIE_COLORS.redDot};margin-right:8px;vertical-align:1px;"></span>`
    : '';
  const preheader = preheaderOf(spec.preheader);
  const filler = '&#847;&zwnj;&nbsp;'.repeat(30);
  const reasons = Array.isArray(spec.footerReason) ? spec.footerReason : [spec.footerReason];
  const help = helpText(spec);
  const register = registerLine(l);
  const footerText = `${body(12, 19)};color:${C.onDarkMuted};`;

  const content = spec.blocks.map((b) => blockHtml(b, ctx, de)).join('');
  const banner = spec.banner
    ? `<tr><td align="center" style="padding:12px 12px 0;"><p style="margin:0 0 10px;${body(11, 16, 600)};letter-spacing:.14em;text-transform:uppercase;color:#9b2c22;">${esc(spec.banner)}</p></td></tr>`
    : '';

  return `<!doctype html>
<html lang="${l}" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,address=no,email=no,date=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(spec.title ?? spec.headline)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  :root{color-scheme:light dark;supported-color-schemes:light dark;}
  body{margin:0;padding:0;background:${C.canvas};-webkit-text-size-adjust:100%;}
  a{color:${ctx.accent};}
  @media (max-width:620px){
    .px{padding-left:${L.mobileGutter}px!important;padding-right:${L.mobileGutter}px!important;}
    .h1{font-size:24px!important;line-height:30px!important;}
    .qr{display:block!important;width:100%!important;padding-left:0!important;padding-right:0!important;}
  }
  @media (prefers-color-scheme:dark){
    .card{background:${C.darkCard}!important;}
    .card p,.card td,.card h1,.card strong{color:${C.darkText}!important;}
    .card .mut{color:${C.darkMuted}!important;}
    .card .lbl,.card .lnk{color:${C.onDarkGold}!important;}
    .card .fact{background:${C.darkPanel}!important;}
    .card .btn{border-color:${C.darkText}!important;color:${C.darkText}!important;}
  }
</style>
</head>
<body style="margin:0;padding:0;background:${C.canvas};">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${C.canvas};">${esc(preheader)}${filler}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.canvas};">
${banner}<tr><td align="center" style="padding:${spec.banner ? '0' : '24px'} 12px 32px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" align="center"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${L.width}px;">
<tr><td class="px" style="background:${band};padding:26px ${L.gutter}px;border-radius:${L.radiusMd}px ${L.radiusMd}px 0 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="vertical-align:middle;"><img src="${esc(EMAIL_LINKS.wordmark(base))}" width="${L.wordmarkWidth}" height="${L.wordmarkHeight}" alt="${esc(EMAIL_COPY.logoAlt)}" style="display:block;border:0;width:${L.wordmarkWidth}px;height:auto;color:${C.onDark};${body(20, 24, 400)};"></td>
<td align="right" style="vertical-align:middle;${body(11, 16, 600)};letter-spacing:.16em;text-transform:uppercase;color:${C.onDarkGold};">${dot}${esc(divisionLabel)}</td>
</tr></table>
</td></tr>
<tr><td class="card" style="background:${C.card};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td class="px" style="padding:40px ${L.gutter}px 8px;">
<h1 class="h1" style="margin:0 0 18px;font:400 28px/34px ${F.display};color:${C.ink};">${esc(spec.headline)}</h1>
${spec.greeting ? `<p style="margin:0 0 18px;${body()};color:${C.ink};">${esc(spec.greeting)}</p>` : ''}
</td></tr>
${content}
${help ? `<tr><td class="px" style="padding:6px ${L.gutter}px 34px;"><p class="mut" style="margin:0;padding-top:18px;border-top:1px solid ${C.hairline};${body(14, 22)};color:${C.muted};">${richHtml(help, ctx)}</p></td></tr>` : `<tr><td style="padding:0 0 18px;font-size:1px;line-height:1px;">&nbsp;</td></tr>`}
</table>
</td></tr>
<tr><td class="px" style="background:${band};padding:24px ${L.gutter}px;border-radius:0 0 ${L.radiusMd}px ${L.radiusMd}px;">
<p style="margin:0 0 6px;${footerText}">${esc(companyLine())}</p>
${register ? `<p style="margin:0 0 10px;${footerText}">${esc(register)}</p>` : ''}
${reasons.map((r) => `<p style="margin:0 0 6px;${footerText}">${esc(r)}</p>`).join('\n')}
<p style="margin:4px 0 0;${footerText}"><a href="${esc(EMAIL_LINKS.privacy(base))}" style="color:${C.onDarkGold};text-decoration:underline;">${esc(pick(EMAIL_COPY.privacy, l))}</a> · <a href="${esc(EMAIL_LINKS.imprint(base))}" style="color:${C.onDarkGold};text-decoration:underline;">${esc(pick(EMAIL_COPY.imprint, l))}</a></p>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

/* ── Plain text ──────────────────────────────────────────────────────────── */

function richText(rich: Rich): string {
  return parts(rich)
    .map((p) => {
      if (typeof p === 'string') return p;
      if ('href' in p) {
        const href = safeHref(p.href);
        if (!href) return p.text;
        const target = href.replace(/^mailto:|^tel:/i, '');
        // A phone number or address that IS the link text needs no repetition.
        const same = (s: string) => s.replace(/[\s()/-]/g, '').toLowerCase();
        return same(p.text) === same(target) ? p.text : `${p.text} (${target})`;
      }
      if ('strong' in p) return p.strong;
      return p.muted;
    })
    .join('');
}

function textBlock(block: EmailBlock, de: boolean): string[] {
  switch (block.type) {
    case 'facts': {
      if (!block.rows.length) return [];
      const heading = block.label ? [block.label.toLocaleUpperCase(de ? 'de-DE' : 'en-GB')] : [];
      const lines = block.rows.map((r) => {
        let line = `${r.label}: ${r.value}`;
        if (r.detail) line += ` – ${r.detail}`;
        if (r.previous) line += ` (${de ? 'bisher' : 'previously'}: ${r.previous})`;
        return line;
      });
      if (block.footnote) lines.push('', block.footnote);
      return [...heading, ...lines];
    }
    case 'section': {
      const out: string[] = [];
      if (block.label) out.push(block.label.toLocaleUpperCase(de ? 'de-DE' : 'en-GB'));
      for (const p of block.body ?? []) out.push(richText(p));
      for (const item of block.list ?? []) out.push(`- ${item}`);
      return out.length > (block.label ? 1 : 0) ? out : [];
    }
    case 'tickets': {
      if (!block.tickets.length) return [];
      const out: string[] = [];
      if (block.label) out.push(block.label.toLocaleUpperCase(de ? 'de-DE' : 'en-GB'));
      if (block.intro) out.push(block.intro);
      for (const t of block.tickets) out.push(`${t.label} – ${pick(EMAIL_COPY.ticketCode, de ? 'de' : 'en')}: ${t.code}`);
      return out;
    }
    case 'actions': {
      const out: string[] = [];
      for (const a of [block.primary, block.secondary]) {
        const href = a ? safeHref(a.href) : null;
        if (a && href) out.push(`${a.label}: ${href}`);
      }
      return out;
    }
    case 'note':
      return [richText(block.body)];
    case 'divider':
      return ['————'];
  }
}

function renderText(spec: EmailSpec): string {
  const l = spec.locale;
  const de = l === 'de';
  const base = spec.siteUrl ?? SITE_URL;
  const out: string[] = [];
  if (spec.banner) out.push(`[${spec.banner}]`, '');
  out.push(`BoLaGio ${pick(DIVISION_LABEL[spec.division], l)}`, '', spec.headline, '='.repeat(Math.min(spec.headline.length, 60)), '');
  if (spec.greeting) out.push(spec.greeting, '');
  for (const block of spec.blocks) {
    const lines = textBlock(block, de);
    if (lines.length) out.push(...lines, '');
  }
  const help = helpText(spec);
  if (help) out.push(richText(help), '');
  out.push('--', companyLine());
  const register = registerLine(l);
  if (register) out.push(register);
  for (const r of Array.isArray(spec.footerReason) ? spec.footerReason : [spec.footerReason]) out.push(r);
  out.push(`${pick(EMAIL_COPY.privacy, l)}: ${EMAIL_LINKS.privacy(base)}`, `${pick(EMAIL_COPY.imprint, l)}: ${EMAIL_LINKS.imprint(base)}`);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
