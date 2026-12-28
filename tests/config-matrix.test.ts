/**
 * The configuration matrix is complete, the written page is current, and the
 * preflight tells the truth without printing a value.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MATRIX, NAMES, markdown } from '@/scripts/config-matrix.mjs';

const ROOT = path.resolve(__dirname, '..');
/** Read by the framework, or by the Atelier, which documents its own. */
const ELSEWHERE = /^(NODE_ENV|ATELIER_\w+)$/;

function variablesInSource(): string[] {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'lib', 'app', 'components', 'middleware.ts', 'worker-entry.ts'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes('_archive'));
  const NAME = '([A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+)';
  const patterns = [
    new RegExp(`\\b(?:process\\.env|source|env)\\.${NAME}\\b`, 'g'),
    new RegExp(`\\b(?:env|intEnv|read|isOn)\\(\\s*(?:\\w+\\s*,\\s*)?'${NAME}'`, 'g'),
  ];
  const found = new Set<string>();
  for (const f of files) {
    const text = readFileSync(path.join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const p of patterns) for (const m of Array.from(text.matchAll(p))) if (!ELSEWHERE.test(m[1])) found.add(m[1]);
  }
  return Array.from(found).sort();
}

function preflight(env: Record<string, string>, ...args: string[]): { code: number | null; out: string } {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'preflight-')), 'env');
  writeFileSync(file, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n'));
  const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', 'scripts/release-preflight.mjs', file, ...args], { cwd: ROOT, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

const word = (...parts: string[]) => parts.join('_');
const PRODUCTION: Record<string, string> = Object.fromEntries(
  (MATRIX as [string, { name: string; production: string }[]][]).flatMap(([, rows]) => rows).filter((r) => /^(R|P|M)/.test(r.production)).map((r) => [r.name, `CANARY-${r.name}-0123456789abcdef0123456789abcdef`])
);
Object.assign(PRODUCTION, {
  APP_ENV: 'production', BEDS24_MODE: 'live', PAYPAL_MODE: 'live', STRIPE_MODE: 'live',
  STRIPE_SECRET_KEY: word('rk', 'live', 'CANARY'), STRIPE_PUBLISHABLE_KEY: word('pk', 'live', 'CANARY'), STRIPE_WEBHOOK_SECRET: word('whsec', 'CANARY'),
  BOLAGIO_GUEST_MAIL: 'app', BOLAGIO_MAIL_TRANSPORT: 'resend',
});

describe('the configuration matrix', () => {
  it('has a row for every variable the source reads, and only one', () => {
    const inSource = variablesInSource();
    expect(inSource.length).toBeGreaterThan(70);
    expect(inSource.filter((n) => !NAMES.includes(n))).toEqual([]);
    expect(NAMES.filter((n: string, i: number) => NAMES.indexOf(n) !== i)).toEqual([]);
  });

  it('names nothing the source no longer reads', () => {
    const inSource = new Set(variablesInSource());
    expect(NAMES.filter((n: string) => !inSource.has(n))).toEqual([]);
  });

  it('is what docs/release/configuration-matrix.md says', () => {
    expect(readFileSync(path.join(ROOT, 'docs/release/configuration-matrix.md'), 'utf8')).toBe(markdown());
  });
});

describe('the release preflight', () => {
  it('passes a complete production configuration with sales shut, and prints no value', () => {
    const r = preflight(PRODUCTION);
    expect(r.out).toContain('verdict: configuration complete');
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('CANARY');
  });

  it('refuses the same configuration for paid booking while the legal texts are missing', () => {
    const r = preflight({ ...PRODUCTION, DIRECT_BOOKING_ENABLED: 'true' }, '--paid');
    expect(r.code).toBe(1);
    for (const code of ['LEGAL_CANCELLATION_POLICY_UNAPPROVED', 'LEGAL_WITHDRAWAL_NOTICE_UNAPPROVED', 'LEGAL_BOOKING_TERMS_UNAPPROVED', 'LEGAL_PRIVACY_NOTICE_UNAPPROVED', 'LEGAL_PRICE_COMPLETENESS_UNCONFIRMED', 'ONLINE_BOOKING is empty']) expect(r.out).toContain(code);
    expect(r.out).not.toContain('CANARY');
  });

  it('names a missing secret, a wrong mode and a test switch', () => {
    const { BEDS24_REFRESH_TOKEN: _gone, ...rest } = PRODUCTION;
    const r = preflight({ ...rest, PAYPAL_MODE: 'sandbox', BOOKING_TEST_TERMS: 'true' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('BEDS24_REFRESH_TOKEN (Beds24; set as secret)');
    expect(r.out).toContain('PAYPAL_MODE must be exactly "live" on production');
    expect(r.out).toContain('TEST_TERMS_OUTSIDE_STAGING');
  });
});

describe('the staging scripts sign what the application verifies', () => {
  it('ops/staging/sign.sh produces a v2 signature the verifier accepts', async () => {
    process.env.N8N_INTERNAL_SECRET = 'test-only-secret';
    const { verifyN8nSignature, resetNonceCache } = await import('@/lib/n8n/signing');
    resetNonceCache();
    const out = execFileSync('bash', ['-c', '. ops/staging/sign.sh; signed_get_headers /api/internal/health'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, N8N_INTERNAL_SECRET: 'test-only-secret' } });
    const headers = Object.fromEntries(out.trim().split('\n').filter((l) => l !== '-H').map((l) => l.split(': ') as [string, string]));
    expect(await verifyN8nSignature(new Request('https://example.com/api/internal/health', { headers }), '')).toEqual({ ok: true, version: 2 });
    delete process.env.N8N_INTERNAL_SECRET;
    for (const f of ['health-check.sh', 'smoke-test.sh']) expect(readFileSync(path.join(ROOT, 'ops/staging', f), 'utf8')).not.toContain('v1=');
  });
});
