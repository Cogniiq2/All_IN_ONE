'use client';

/**
 * Cloudflare Turnstile for the public enquiry and waitlist forms.
 *
 * OFF unless NEXT_PUBLIC_TURNSTILE_SITE_KEY is set at build time: then nothing
 * renders, no script loads, and the forms behave exactly as before. When set,
 * Cloudflare's script is loaded lazily — only once the form is (nearly) in view —
 * and the widget runs `interaction-only`: invisible unless Cloudflare needs the
 * visitor to click. The server checks the token only where TURNSTILE_SECRET_KEY
 * is set (lib/security/turnstile.ts `turnstileGate`).
 *
 * Third-party embed: the script runs in the visitor's browser and contacts
 * Cloudflare. It needs a mention in the privacy notice (and a consent decision)
 * before it is enabled in production — an owner/legal decision, flagged in
 * docs/website-enquiry.md, not assumed here.
 *
 * Tokens are single-use: a form calls `reset()` after every submission attempt.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

type Locale = 'de' | 'en';
type Api = {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id?: string): void;
  remove(id: string): void;
};

declare global {
  interface Window {
    turnstile?: Api;
  }
}

const COPY = {
  waiting: {
    de: 'Einen Moment bitte – die Sicherheitsprüfung läuft noch.',
    en: 'One moment please – the security check is still running.',
  },
  failed: {
    de: 'Die Sicherheitsprüfung konnte nicht geladen werden. Bitte laden Sie die Seite neu oder schreiben Sie uns direkt.',
    en: 'The security check could not load. Please reload the page or write to us directly.',
  },
} as const;

let loading: Promise<Api> | null = null;

function loadScript(): Promise<Api> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<Api>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile unavailable')));
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('turnstile unavailable'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export const turnstileEnabled = (): boolean => SITE_KEY !== '';

function Widget({ action, locale, onToken, onFailed }: { action: string; locale: Locale; onToken: (t: string | null) => void; onFailed: (f: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    let id: string | null = null;
    const start = () =>
      loadScript()
        .then((api) => {
          if (cancelled) return;
          id = api.render(el, {
            sitekey: SITE_KEY,
            action,
            appearance: 'interaction-only',
            language: locale,
            callback: (t: string) => {
              onToken(t);
              onFailed(false);
            },
            'expired-callback': () => onToken(null),
            'error-callback': () => {
              onToken(null);
              onFailed(true);
            },
          });
        })
        .catch(() => {
          if (!cancelled) onFailed(true);
        });
    // Only once the form is (nearly) on screen: no Cloudflare request for a visitor who never sees it.
    const io =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(
            (entries) => {
              if (entries.some((e) => e.isIntersecting)) {
                io?.disconnect();
                void start();
              }
            },
            { rootMargin: '200px' },
          )
        : null;
    if (io) io.observe(el);
    else void start();
    return () => {
      cancelled = true;
      io?.disconnect();
      if (id && window.turnstile) {
        try {
          window.turnstile.remove(id);
        } catch {
          /* already gone */
        }
      }
    };
  }, [action, locale, onToken, onFailed]);
  return <div ref={ref} className="min-h-px" />;
}

export interface TurnstileHandle {
  enabled: boolean;
  /** The current token, or null (not enabled, not solved yet, expired). */
  token: string | null;
  /** True when the form may submit: Turnstile is off, or a token is present. */
  ready: boolean;
  /** Call when submit is pressed without a token: shows "one moment". */
  nudge: () => void;
  /** Call after every submission attempt: a token is single-use. */
  reset: () => void;
  /** Place just above the submit button. null when Turnstile is off. */
  widget: ReactNode;
}

export function useTurnstile(action: string, locale: Locale): TurnstileHandle {
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [nudged, setNudged] = useState(false);
  const [round, setRound] = useState(0);
  const onToken = useCallback((t: string | null) => {
    setToken(t);
    if (t) setNudged(false);
  }, []);
  const reset = useCallback(() => {
    setToken(null);
    setRound((r) => r + 1);
  }, []);
  const nudge = useCallback(() => setNudged(true), []);
  const enabled = SITE_KEY !== '';
  const note = failed ? COPY.failed[locale] : nudged && !token ? COPY.waiting[locale] : null;
  return {
    enabled,
    token,
    ready: !enabled || token !== null,
    nudge,
    reset,
    widget: enabled ? (
      <div>
        <Widget key={round} action={action} locale={locale} onToken={onToken} onFailed={setFailed} />
        {note && (
          <p role="status" className="mt-2 text-xs leading-relaxed opacity-80">
            {note}
          </p>
        )}
      </div>
    ) : null,
  };
}
