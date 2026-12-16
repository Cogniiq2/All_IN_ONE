/**
 * C-08 (CSV formula injection in finance exports) and C-10 (JSON-LD script
 * break-out): what reaches a spreadsheet or an HTML tokenizer is data.
 */

import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { csvEscape, parseCsv, toCsv } from '@/lib/finance/import/csv';
import { JsonLd, serializeJsonLd } from '@/components/shared/json-ld';

describe('C-08: finance CSV cells cannot run as formulas', () => {
  it('prefixes formula-leading text with an apostrophe', () => {
    for (const evil of ['=HYPERLINK("https://evil.example","x")', '+SUM(A1)', '-2+3+cmd|\' /C calc\'!A0', '@SUM(1)', '\tTAB', '\rCR']) {
      expect(csvEscape(evil).replace(/^"/, '').startsWith("'"), JSON.stringify(evil)).toBe(true);
    }
  });

  it('leaves plain signed decimals as numbers — the ledger amounts', () => {
    for (const n of ['-12,50', '-7', '3.5', '0,00', '-1000,01']) expect(csvEscape(n)).toBe(n.includes(',') ? `"${n}"` : n);
    expect(csvEscape(-42)).toBe('-42');
  });

  it('still quotes separators and doubles quotes, and round-trips through the parser', () => {
    expect(csvEscape('a;b')).toBe('"a;b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    const text = toCsv(['counterparty', 'amount'], [['=cmd()', '-12,50'], ['Plain GmbH', '3,00']]);
    const parsed = parseCsv(text.replace(/^\uFEFF/, ''));
    expect(parsed.rows[0]).toEqual({ counterparty: "'=cmd()", amount: '-12,50' });
  });
});

describe('C-10: JSON-LD cannot close its <script>', () => {
  const hostile = { '@type': 'Article', headline: '</script><script>alert(1)</script>', note: 'a & b > c', sep: 'x\u2028y\u2029z' };

  it('escapes <, >, & and the JS line separators, and stays the same JSON', () => {
    const out = serializeJsonLd(hostile);
    expect(out).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(out)).toEqual(hostile);
  });

  it('the rendered element contains exactly one script', () => {
    const html = renderToStaticMarkup(createElement(JsonLd, { data: hostile }));
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
  });
});
