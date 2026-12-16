'use client';

import { useState, useTransition } from 'react';
import { cancelMfaAction, verifyMfaAction } from '@/lib/admin/mfa-actions';

/**
 * The second sign-in step (C-01). `enrol` shows the authenticator secret
 * once, for an operator who has no factor yet; `verify` asks for the code.
 * The secret is rendered only inside this sealed, ten-minute step and is
 * never sent anywhere but this operator's own browser.
 */
export function MfaForm({ step, secret, otpauthUri }: { step: 'enrol' | 'verify'; secret?: string; otpauthUri?: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = (formData: FormData) => {
    setError(null);
    start(async () => {
      const result = await verifyMfaAction(formData);
      if (result?.error) setError(result.error);
    });
  };
  const grouped = secret ? secret.replace(/(.{4})/g, '$1 ').trim() : null;

  return (
    <div className="grid gap-4">
      {step === 'enrol' && (
        <div className="bc-notice" data-tone="caution" role="status">
          <div>
            <strong>Set up your authenticator.</strong> Add this key to an authenticator app (manual entry, time-based), then enter the six-digit code it shows.
            {grouped && (
              <p className="bc-mono" style={{ marginTop: 10, fontSize: 13, letterSpacing: '0.04em', wordBreak: 'break-all' }} aria-label="Authenticator key">
                {grouped}
              </p>
            )}
            {otpauthUri && (
              <p style={{ marginTop: 8 }}>
                <a href={otpauthUri} style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>Open in an authenticator app on this device</a>
              </p>
            )}
          </div>
        </div>
      )}

      <form action={submit} className="grid gap-4" aria-describedby={error ? 'mfa-error' : undefined}>
        <div className="bc-field">
          <label htmlFor="code">Six-digit code</label>
          <input
            id="code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            maxLength={7}
            required
            autoFocus
            className="bc-input bc-mono"
            spellCheck={false}
            disabled={pending}
          />
        </div>

        {error && (
          <div id="mfa-error" className="bc-notice" data-tone="critical" role="alert" aria-live="assertive">
            <div>{error}</div>
          </div>
        )}

        <button type="submit" className="bc-btn primary" style={{ width: '100%', height: 42 }} disabled={pending} data-pending={pending ? 'true' : undefined}>
          {step === 'enrol' ? 'Confirm and sign in' : 'Verify and sign in'}
        </button>
      </form>

      <form action={cancelMfaAction}>
        <button type="submit" className="bc-btn" style={{ width: '100%', height: 38 }}>
          Start over
        </button>
      </form>
    </div>
  );
}
