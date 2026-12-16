import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The isolation boundary between accommodation and the Atelier, as code:
 * neither side imports the other's domain, database client or payment code.
 */
const root = path.resolve(__dirname, '../..');
function files(dir: string): string[] {
  const abs = path.join(root, dir);
  try { statSync(abs); } catch { return []; }
  return readdirSync(abs, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(ts|tsx)$/.test(f))
    .map((f) => path.join(dir, f));
}
function imports(file: string): string[] {
  const src = readFileSync(path.join(root, file), 'utf8');
  return Array.from(src.matchAll(/from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)).map((m) => m[1] ?? m[2]);
}

const ATELIER = [...files('lib/atelier'), ...files('app/api/atelier')];
const ACCOMMODATION = [...files('lib/booking'), ...files('lib/payments'), ...files('lib/finance'), ...files('lib/supabase'), ...files('app/api/booking'), ...files('app/api/webhooks')];

describe('accommodation ⟂ Atelier', () => {
  it('finds both sides', () => {
    expect(ATELIER.length).toBeGreaterThan(10);
    expect(ACCOMMODATION.length).toBeGreaterThan(50);
  });

  it('Atelier code imports no accommodation domain, payment, finance or database module', () => {
    const forbidden = /^@\/lib\/(booking|payments|finance|supabase|admin\/queries|integrations|messaging|n8n)(\/|$)/;
    const leaks = ATELIER.flatMap((f) => imports(f).filter((i) => forbidden.test(i)).map((i) => `${f} → ${i}`));
    expect(leaks).toEqual([]);
  });

  it('accommodation code imports nothing from the Atelier', () => {
    const leaks = ACCOMMODATION.flatMap((f) => imports(f).filter((i) => i.startsWith('@/lib/atelier') || i.startsWith('@/app/api/atelier')).map((i) => `${f} → ${i}`));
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
