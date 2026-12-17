/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE PREVIEW SANDBOX — a preview Worker cannot reach anything outside itself.
 *
 * `bolagio-preview` (APP_ENV=preview) exists so the owners can review the
 * whole system on demonstration data. Each feature already refuses to act in
 * preview (Control demo, Atelier preview, enquiry routes). This is the second,
 * independent lock underneath them: on a preview Worker every outbound
 * `fetch` to another host is refused before any I/O — n8n, Resend, Stripe,
 * PayPal, Beds24, Supabase, Turnstile, anything. A stale secret left on the
 * Worker, or a code path that forgot its own preview check, therefore still
 * cannot send an enquiry, an email, a payment request or a database write.
 *
 * Installed once at module scope by worker-entry.ts (before the OpenNext
 * worker evaluates, so no client can capture the unguarded function) and
 * armed per request from the Worker's own `env.APP_ENV`. Production, staging
 * and local are unaffected: the guard passes every call straight through
 * unless the Worker declared itself `preview`. Bindings (`env.ASSETS`) are not
 * `fetch` calls and keep working.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const PREVIEW_OUTBOUND_BLOCKED = 'PREVIEW_OUTBOUND_BLOCKED';

/** Hosts a preview Worker may still call: itself (workers.dev) and a local `wrangler dev`. */
export function previewMayFetch(target: string): boolean {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    // A relative URL has no meaning server-side; refuse rather than guess.
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return true;
  return /^bolagio-preview\.[a-z0-9-]+\.workers\.dev$/.test(host);
}

type Fetch = typeof fetch;
type Mode = 'unarmed' | 'preview' | 'pass';

const STATE = Symbol.for('bolagio.previewSandbox');
interface SandboxState {
  mode: Mode;
  original: Fetch;
  blocked: number;
}

function state(): SandboxState | undefined {
  return (globalThis as unknown as Record<symbol, SandboxState | undefined>)[STATE];
}

function targetOf(input: Parameters<Fetch>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return (input as Request).url;
}

/** Wraps `globalThis.fetch` once. Idempotent. */
export function installPreviewSandbox(): void {
  if (state()) return;
  const original = globalThis.fetch.bind(globalThis) as Fetch;
  const s: SandboxState = { mode: 'unarmed', original, blocked: 0 };
  (globalThis as unknown as Record<symbol, SandboxState>)[STATE] = s;
  const guarded = ((input: Parameters<Fetch>[0], init?: Parameters<Fetch>[1]) => {
    if (s.mode === 'preview') {
      const target = targetOf(input);
      if (!previewMayFetch(target)) {
        s.blocked += 1;
        let host = 'invalid';
        try {
          host = new URL(target).hostname;
        } catch {
          /* keep 'invalid' */
        }
        // Host only: never the path, query, headers or body (they may carry tokens or personal data).
        console.warn(JSON.stringify({ scope: 'preview-sandbox', outcome: 'blocked', host }));
        return Promise.reject(new TypeError(`${PREVIEW_OUTBOUND_BLOCKED}: outbound requests are disabled on the preview Worker`));
      }
    }
    return original(input, init);
  }) as Fetch;
  globalThis.fetch = guarded;
}

/**
 * Arms the guard from the Worker's declared environment. Once a Worker has
 * declared `preview` it never disarms (an isolate serves one Worker).
 */
export function armPreviewSandbox(appEnv: unknown): void {
  const s = state();
  if (!s || s.mode === 'preview') return;
  s.mode = appEnv === 'preview' ? 'preview' : 'pass';
}

export function previewSandboxStatus(): { installed: boolean; mode: Mode | null; blocked: number } {
  const s = state();
  return { installed: Boolean(s), mode: s?.mode ?? null, blocked: s?.blocked ?? 0 };
}
