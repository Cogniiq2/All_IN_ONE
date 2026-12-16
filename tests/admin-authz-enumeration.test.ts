import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { can } from '@/lib/admin/permissions';

/**
 * C-02 — every screen of BoLaGio Control authorises itself.
 *
 * In the App Router a layout and its page render concurrently, so the
 * control layout's `requireOperator('view')` does not stop a page from
 * starting its own data reads. Each page therefore calls `requireOperator`
 * itself, first, with the capability its section needs; each route handler
 * (CSV exports, previews) checks the operator before it reads anything.
 *
 * Enumerated from the filesystem, so a page added later without the check
 * fails here rather than in production.
 */
const root = path.resolve(__dirname, '..');
const CONTROL = 'app/(admin)/admin/(control)';

function walk(dir: string, name: string): string[] {
  return readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => path.basename(f) === name)
    .map((f) => path.join(dir, f).split(path.sep).join('/'));
}

const PAGES = walk(CONTROL, 'page.tsx');
const ROUTES = walk(CONTROL, 'route.ts');

/** The capability a section's pages must ask for, at least. */
function sectionCapability(file: string): string {
  const rel = file.slice(CONTROL.length + 1);
  if (rel.startsWith('finance/')) return 'finance.view';
  if (rel.startsWith('commercial/')) return 'commercial.view';
  if (rel.startsWith('atelier/')) return 'atelier.';
  // The enquiry inbox holds names and contact details: its own read capability.
  if (rel.startsWith('enquiries/')) return 'enquiries.view';
  return 'view';
}

function defaultExportBody(src: string): string | null {
  const m = src.match(/^export default async function .*\{\n([\s\S]*)$/m);
  return m ? m[1] : null;
}

describe('C-02: per-page authorisation in Control', () => {
  it('finds every Control page', () => {
    expect(PAGES.length).toBeGreaterThanOrEqual(40);
    expect(PAGES).toContain(`${CONTROL}/page.tsx`);
    expect(PAGES).toContain(`${CONTROL}/finance/vat/page.tsx`);
  });

  it.each(PAGES)('%s awaits requireOperator first, with its section capability', (file) => {
    const src = readFileSync(path.join(root, file), 'utf8');
    expect(src).toMatch(/import \{[^}]*\brequireOperator\b[^}]*\} from '@\/lib\/admin\/auth'/);
    const body = defaultExportBody(src);
    expect(body, 'the default export is an async function').not.toBeNull();
    // The first statement of the page (comments aside) is the check.
    const first = body!
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('//'));
    expect(first).toMatch(/requireOperator\('([a-z_.]+)'/);
    const capability = first!.match(/requireOperator\('([a-z_.]+)'/)![1];
    const wanted = sectionCapability(file);
    if (wanted.endsWith('.')) expect(capability.startsWith(wanted), `${file}: ${capability}`).toBe(true);
    else expect(capability, file).toBe(wanted);
    // A capability that no role holds would lock everyone out — it must be real.
    expect(can('admin', capability as never), `${capability} is a known capability`).toBe(true);
  });

  it.each(ROUTES)('%s checks the operator before reading', (file) => {
    const src = readFileSync(path.join(root, file), 'utf8');
    expect(src).toMatch(/\b(requireOperator|currentOperator|operatorFor)\(/);
  });

  it('no page reads an operator only through currentOperator()', () => {
    const offenders = PAGES.filter((f) => {
      const src = readFileSync(path.join(root, f), 'utf8');
      return /currentOperator\(/.test(src) && !/requireOperator\(/.test(src);
    });
    expect(offenders).toEqual([]);
  });
});
