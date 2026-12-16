import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The isolation boundary between accommodation and the Atelier, as code:
 * neither side imports the other's domain, database client or payment code.
 *
 * C-13: the first version read only `from '@/…'` imports in lib/ and
 * app/api/. This one
 *   - reads every import form: `import … from`, side-effect `import '…'`,
 *     `export … from`, dynamic `import()` and `require()`;
 *   - resolves relative specifiers (`./x`, `../x`) to the `@/` path they
 *     name, so a relative hop cannot step over the boundary unseen;
 *   - covers the Atelier's pages and components (app/(site)/atelier,
 *     app/(admin)/admin/(control)/atelier, components/atelier,
 *     components/admin/atelier) and the accommodation's Control pages and
 *     components, not just lib/ and app/api/.
 *
 * Control's shell (layout, navigation) and the operations layer (lib/ops)
 * deliberately see both divisions and are not on either side.
 */
const root = path.resolve(__dirname, '../..');

function files(dir: string, exclude: string[] = []): string[] {
  const abs = path.join(root, dir);
  try { statSync(abs); } catch { return []; }
  return readdirSync(abs, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(ts|tsx|js|mjs)$/.test(f))
    .map((f) => path.join(dir, f))
    .filter((f) => !exclude.some((e) => f.startsWith(e)));
}

const IMPORT_FORMS = [
  /\bfrom\s+['"]([^'"]+)['"]/g, // import … from '…' and export … from '…'
  /\bimport\s+['"]([^'"]+)['"]/g, // side-effect import '…'
  /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g, // dynamic import('…')
  /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g, // require('…')
];

/** Every specifier a file imports, with relative ones resolved to their `@/` form. */
function imports(file: string, source?: string): string[] {
  const src = source ?? readFileSync(path.join(root, file), 'utf8');
  const out = new Set<string>();
  for (const form of IMPORT_FORMS) {
    for (const m of Array.from(src.matchAll(form))) {
      const spec = m[1];
      if (spec.startsWith('.')) {
        const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file.split(path.sep).join('/')), spec));
        out.add(`@/${resolved}`);
      } else {
        out.add(spec);
      }
    }
  }
  return Array.from(out);
}

const ATELIER_CONTROL = 'app/(admin)/admin/(control)/atelier';
const ATELIER = [
  ...files('lib/atelier'),
  ...files('app/api/atelier'),
  ...files('app/(site)/atelier'),
  ...files(ATELIER_CONTROL),
  ...files('components/atelier'),
  ...files('components/admin/atelier'),
];
const CONTROL_SHELL = ['app/(admin)/admin/(control)/layout.tsx', 'components/admin/shell'];
const ACCOMMODATION = [
  ...files('lib/booking'),
  ...files('lib/payments'),
  ...files('lib/finance'),
  ...files('lib/supabase'),
  ...files('app/api/booking'),
  ...files('app/api/webhooks'),
  ...files('app/(admin)/admin/(control)', [ATELIER_CONTROL, ...CONTROL_SHELL]),
  ...files('components/admin', ['components/admin/atelier', ...CONTROL_SHELL]),
  ...files('components/booking'),
];

const ATELIER_PATH = /^@\/(lib\/atelier|app\/api\/atelier|app\/\(site\)\/atelier|app\/\(admin\)\/admin\/\(control\)\/atelier|components\/atelier|components\/admin\/atelier)(\/|$)/;
const ACCOMMODATION_PATH = /^@\/(lib\/(booking|payments|finance|supabase|admin\/queries|integrations|messaging|n8n)|app\/api\/(booking|webhooks)|components\/booking)(\/|$)/;

describe('the import reader (C-13)', () => {
  it('sees every import form and resolves relative paths', () => {
    const src = [
      "import a from '@/lib/booking/x';",
      "import '../../booking/side-effect';",
      "export { b } from './sibling';",
      "const c = await import('@/lib/payments/y');",
      "const d = require('@/lib/finance/z');",
    ].join('\n');
    const found = imports('lib/atelier/sub/file.ts', src);
    expect(found).toEqual(expect.arrayContaining([
      '@/lib/booking/x',
      '@/lib/booking/side-effect',
      '@/lib/atelier/sub/sibling',
      '@/lib/payments/y',
      '@/lib/finance/z',
    ]));
    expect(found.filter((i) => ACCOMMODATION_PATH.test(i))).toHaveLength(4);
  });
});

describe('accommodation ⟂ Atelier', () => {
  it('finds both sides, including pages and components', () => {
    expect(ATELIER.length).toBeGreaterThan(10);
    expect(ACCOMMODATION.length).toBeGreaterThan(50);
    expect(ATELIER.some((f) => f.startsWith('app/(site)/atelier'))).toBe(true);
    expect(ATELIER.some((f) => f.startsWith(ATELIER_CONTROL))).toBe(true);
    expect(ACCOMMODATION.some((f) => f.startsWith('app/(admin)/admin/(control)/finance'))).toBe(true);
    expect(ACCOMMODATION.some((f) => f.startsWith('components/admin'))).toBe(true);
  });

  it('Atelier code imports no accommodation domain, payment, finance or database module', () => {
    const leaks = ATELIER.flatMap((f) => imports(f).filter((i) => ACCOMMODATION_PATH.test(i)).map((i) => `${f} → ${i}`));
    expect(leaks).toEqual([]);
  });

  it('accommodation code imports nothing from the Atelier', () => {
    const leaks = ACCOMMODATION.flatMap((f) => imports(f).filter((i) => ATELIER_PATH.test(i)).map((i) => `${f} → ${i}`));
    expect(leaks).toEqual([]);
  });

  it('no Atelier module reads the accommodation credentials', () => {
    const offenders = ATELIER.filter((f) => {
      const src = readFileSync(path.join(root, f), 'utf8');
      return /process\.env\.(SUPABASE_|STRIPE_|PAYPAL_)/.test(src) || /\['(SUPABASE_SERVICE_ROLE_KEY|STRIPE_SECRET_KEY)'\]/.test(src);
    });
    expect(offenders).toEqual([]);
  });
});
