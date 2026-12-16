/**
 * Writes every preview to disk for a human look — only when asked:
 *
 *   EMAIL_PREVIEW_OUT=/some/dir npx vitest run tests/email/preview-out.test.ts
 *
 * One `<id>.<locale>.html` and `.txt` per email plus an index.html. Skipped
 * (not failed) without the variable, so `npm test` never writes files.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EMAIL_PREVIEWS } from '@/lib/email/previews';

const OUT = process.env.EMAIL_PREVIEW_OUT;

describe.skipIf(!OUT)('email preview export', () => {
  it('writes every preview, both locales, and an index', () => {
    const dir = path.resolve(OUT as string);
    mkdirSync(dir, { recursive: true });
    const links: string[] = [];
    for (const p of EMAIL_PREVIEWS) {
      for (const l of p.locales) {
        const r = p.render(l);
        const base = `${p.id}.${l}`;
        writeFileSync(path.join(dir, `${base}.html`), r.html);
        writeFileSync(path.join(dir, `${base}.txt`), `Subject: ${r.subject}\n${r.replyTo ? `Reply-To: ${r.replyTo}\n` : ''}\n${r.text}`);
        const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        links.push(`<li><a href="${base}.html">${esc(p.name.de)}</a> · ${l} · ${p.audience} · <a href="${base}.txt">text</a> — ${esc(r.subject)}</li>`);
      }
    }
    writeFileSync(
      path.join(dir, 'index.html'),
      `<!doctype html><meta charset="utf-8"><title>BoLaGio emails</title><body style="font:14px/1.6 system-ui;margin:32px"><h1>BoLaGio emails · ${EMAIL_PREVIEWS.length}</h1><ol>${links.join('')}</ol>`,
    );
    expect(links.length).toBeGreaterThan(EMAIL_PREVIEWS.length);
  });
});
