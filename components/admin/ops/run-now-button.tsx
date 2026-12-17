'use client';

import { useState, useTransition } from 'react';
import { requeueDeadDeliveriesAction, runJobNowAction, type AutomationActionResult } from '@/lib/admin/automation-actions';

const FAILURE: Record<string, string> = {
  unauthenticated: 'Your session has ended. Sign in again.',
  forbidden: 'Your role cannot do this.',
  preview: 'Preview — read-only. Nothing was changed.',
  unconfigured: 'Not configured on this deployment.',
  invalid: 'Not allowed for this item.',
  rate_limited: 'Ran less than a minute ago.',
  failed: 'Failed. See the server log.',
};

function Outcome({ result }: { result: AutomationActionResult }) {
  if (!result.ok) {
    return (
      <span className="bc-meta bc-ops-wrap" role="alert" style={{ color: 'hsl(var(--bc-critical))', fontSize: 12 }}>
        {result.detail ?? FAILURE[result.reason] ?? 'Nothing was done.'}
      </span>
    );
  }
  return (
    <span className="bc-meta bc-ops-wrap" role="status" style={{ fontSize: 12 }}>
      {result.message}
    </span>
  );
}

/**
 * Start one safe scheduled job now (lib/admin/run-now.ts). The server refuses
 * the preview, demonstration data, a missing capability and a second start
 * within a minute — the button never decides that itself.
 */
export function RunNowButton({ job, disabledReason }: { job: string; disabledReason?: string | null }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<AutomationActionResult | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="bc-btn sm"
        onClick={() => start(async () => setResult(await runJobNowAction(job)))}
        disabled={pending || Boolean(disabledReason)}
        title={disabledReason ?? `Run ${job} now`}
        data-pending={pending ? 'true' : undefined}
        aria-label={`Run ${job} now`}
      >
        Run now
      </button>
      {result && <Outcome result={result} />}
    </div>
  );
}

/** Requeue every dead enquiry delivery of one kind (at most 50), audited once. */
export function RequeueDeadButton({ kind, label, disabledReason }: { kind: string; label: string; disabledReason?: string | null }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<AutomationActionResult | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="bc-btn sm"
        onClick={() => start(async () => setResult(await requeueDeadDeliveriesAction(kind)))}
        disabled={pending || Boolean(disabledReason)}
        title={disabledReason ?? undefined}
        data-pending={pending ? 'true' : undefined}
      >
        {label}
      </button>
      {result && <Outcome result={result} />}
    </div>
  );
}
