'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import type { OpsActionResult } from '@/lib/admin/ops-actions';

const REASON_TEXT: Record<string, string> = {
  preview: 'Preview — read-only. Nothing was changed.',
  forbidden: 'Your role cannot do this.',
  unauthenticated: 'Your session has ended. Sign in again.',
  unconfigured: 'The operations backend is not configured.',
  invalid: 'The input is not valid.',
  not_found: 'Not found.',
  conflict: 'Changed in the meantime.',
  awaiting_infrastructure: 'Awaiting infrastructure.',
  failed: 'The command failed. Nothing was changed.',
};

function OpsResult({ result }: { result: OpsActionResult | null }) {
  if (!result) return null;
  const tone = result.ok ? 'positive' : result.reason === 'preview' ? 'caution' : 'critical';
  const text = result.ok ? result.message : result.reason === 'preview' ? REASON_TEXT.preview : `${REASON_TEXT[result.reason] ?? 'Failed.'}${result.detail ? ` ${result.detail}` : ''}`;
  return (
    <div className="bc-notice" data-tone={tone} role="status" aria-live="polite">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5M12 8h.01" />
      </svg>
      <div>{text}</div>
    </div>
  );
}

/**
 * A form posting FormData to an operations server action. The server action
 * decides everything (capability, preview refusal, validation); this only
 * shows its answer and refreshes the page after a change.
 */
export function OpsForm({
  action,
  children,
  submitLabel,
  resetOnSuccess = false,
  confirm,
  secondary,
}: {
  action: (fd: FormData) => Promise<OpsActionResult>;
  children: ReactNode;
  submitLabel: string;
  resetOnSuccess?: boolean;
  confirm?: string;
  secondary?: boolean;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<OpsActionResult | null>(null);
  const ref = useRef<HTMLFormElement>(null);
  const router = useRouter();
  return (
    <form
      ref={ref}
      className="bc-fin-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const fd = new FormData(e.currentTarget);
        start(async () => {
          const r = await action(fd);
          setResult(r);
          if (r.ok) {
            if (resetOnSuccess) ref.current?.reset();
            router.refresh();
          }
        });
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={`bc-btn ${secondary ? '' : 'primary'}`} disabled={pending} data-pending={pending ? 'true' : undefined}>
          {submitLabel}
        </button>
      </div>
      <OpsResult result={result} />
    </form>
  );
}

/** Status select that reveals the reason field only for "lost" and the outcome field only for "won". */
export function StatusFields({ current, statuses, lostReasons }: { current: string; statuses: Array<{ value: string; label: string }>; lostReasons: Array<{ value: string; label: string }> }) {
  const [status, setStatus] = useState(current);
  return (
    <div className="row">
      <div className="bc-field">
        <label htmlFor="enq-status">Status</label>
        <select id="enq-status" name="status" className="bc-input bc-select" value={status} onChange={(e) => setStatus(e.target.value)}>
          {statuses.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      {status === 'lost' && (
        <div className="bc-field">
          <label htmlFor="enq-lost">Reason lost</label>
          <select id="enq-lost" name="lost_reason" className="bc-input bc-select" defaultValue="" required>
            <option value="" disabled>
              Choose a reason
            </option>
            {lostReasons.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {status === 'won' && (
        <div className="bc-field">
          <label htmlFor="enq-outcome">Outcome reference (optional)</label>
          <input id="enq-outcome" name="outcome_ref" className="bc-input" placeholder="BLG-…, invoice or lease ref" maxLength={200} />
        </div>
      )}
    </div>
  );
}
