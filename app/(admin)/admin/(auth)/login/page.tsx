import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { adminPosture, adminSessionSecret } from '@/lib/admin/config';
import { MFA_PENDING_COOKIE, openPending } from '@/lib/admin/mfa-seal';
import { LoginForm } from '@/components/admin/auth/login-form';
import { MfaForm } from './mfa-form';
import { qrSvgPath } from '@/lib/qr/svg';
import { PreviewFlag } from '@/components/admin/shell/preview-flag';
import { BrandArtMask } from '@/components/brand/logo';
import { brandArt } from '@/lib/content/media';

export const metadata: Metadata = { title: 'Sign in' };

const REASON_TEXT: Record<string, string> = {
  expired: 'Your session has ended. Sign in to continue.',
  ended: 'Your session has ended. Sign in to continue.',
  unconfigured: 'BoLaGio Control is not configured on this deployment.',
};

/**
 * The sign-in screen.
 *
 * Nothing on it is protected data, and nothing on it is a secret: the form
 * posts to a server action, the session is set by the server, and the browser
 * never sees a Supabase client or a key. If the deployment lacks the session
 * secret or the identity service, the form says so and refuses instead of
 * pretending.
 *
 * C-01: after a correct password, where MFA is required, the same page shows
 * the second step — enrol an authenticator, or enter its code — driven by the
 * sealed pending cookie (lib/admin/mfa-seal.ts). The URL does not change, so
 * the middleware's login rule covers both steps.
 */
export default async function LoginPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const posture = adminPosture();
  const pending = posture.mode === 'supabase' ? await openPending(cookies().get(MFA_PENDING_COOKIE)?.value, adminSessionSecret()) : null;
  const preview = posture.mode === 'preview';
  // A preview-demo deployment is configured by its own four variables and
  // needs neither the operator session secret nor Supabase Auth.
  const configured = preview || (posture.sessionSecretConfigured && (posture.mode === 'fixture' || posture.supabaseAuthConfigured));
  const nextRaw = typeof searchParams.next === 'string' ? searchParams.next : '';
  const next = nextRaw.startsWith('/admin') && !nextRaw.startsWith('//') ? nextRaw : '/admin';
  const reason = typeof searchParams.reason === 'string' ? REASON_TEXT[searchParams.reason] ?? null : null;

  return (
    <main className="bc-login">
      <aside className="bc-login-side" aria-hidden="true">
        <div>
          <div className="bc-brand-word">
            <span className="sr-only">BoLaGio</span>
            <BrandArtMask art={brandArt.wordmark} height="1.36em" />
          </div>
          <div className="bc-brand-control">Control</div>
          <div className="bc-brand-sub">Residence Operations</div>
        </div>
        <div className="hidden md:block">
          <p className="bc-display" style={{ fontSize: 'clamp(28px, 3.2vw, 40px)', color: 'hsl(var(--bc-nav-text))', maxWidth: '16ch' }}>
            Every reservation, exactly as it is.
          </p>
          <p style={{ marginTop: 16, maxWidth: '40ch', fontSize: 13.5, color: 'hsl(var(--bc-nav-muted))', lineHeight: 1.6 }}>
            The operating layer behind BoLaGio&rsquo;s residences in Bayreuth. Read from the booking core; nothing here guesses.
          </p>
        </div>
        {preview ? (
          <PreviewFlag />
        ) : (
          <div className="bc-env" data-tone={posture.mode === 'fixture' ? 'caution' : configured ? 'positive' : 'critical'}>
            <i />
            {posture.mode === 'fixture' ? 'Development fixtures' : configured ? 'Internal · Bayreuth' : 'Not configured'}
          </div>
        )}
      </aside>

      <section className="bc-login-form">
        <div className="bc-login-card">
          <p className="bc-label">Operator sign-in</p>
          <h1 className="bc-h1" style={{ marginTop: 10 }}>
            Welcome back.
          </h1>
          <p className="bc-prose" style={{ marginTop: 10, fontSize: 13.5 }}>
            {pending
              ? pending.step === 'enrol'
                ? 'Your account needs a second factor. Set up an authenticator app once; every sign-in will ask for its code.'
                : 'Enter the six-digit code from your authenticator app to finish signing in.'
              : reason ??
              (preview
                ? 'Sign in with the preview credentials to look around. The screens behind this are synthetic.'
                : 'Sign in with the email address and password on your operator account.')}
          </p>
          <div style={{ marginTop: 28 }}>
            {pending ? (
              <MfaForm
                step={pending.step}
                secret={pending.step === 'enrol' ? pending.totpSecret : undefined}
                otpauthUri={pending.step === 'enrol' ? pending.otpauthUri : undefined}
                qr={pending.step === 'enrol' && pending.otpauthUri ? qrSvgPath(pending.otpauthUri) : null}
              />
            ) : (
              <LoginForm next={next} configured={configured} fixture={posture.mode === 'fixture'} preview={preview} />
            )}
          </div>
          <p className="bc-meta" style={{ marginTop: 28, fontSize: 12 }}>
            {preview
              ? 'Preview deployment. No production booking data, no channel manager and no payment provider is reachable from here, and every write is disabled.'
              : 'Access is restricted to listed operators of BoLaGio GmbH. Sign-ins are recorded.'}
          </p>
        </div>
      </section>
    </main>
  );
}
