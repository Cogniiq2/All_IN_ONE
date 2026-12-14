'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ResultNotice } from '@/components/admin/finance/controls';
import { activateAction, approveAction, deleteDraftAction, retireAction, suspendAction, type CommercialResult } from '@/lib/pricing/actions';
import type { PolicyStatus } from '@/lib/pricing/policy-repository';

/**
 * The lifecycle buttons for one version. Each one the operator's role may not
 * use is simply absent; the server refuses it again regardless.
 */
export function VersionActions({
  id,
  version,
  status,
  mayEdit,
  mayApprove,
  maySuspend,
}: {
  id: string;
  version: number;
  status: PolicyStatus;
  mayEdit: boolean;
  mayApprove: boolean;
  maySuspend: boolean;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<CommercialResult | null>(null);
  const router = useRouter();
  const run = (fn: () => Promise<CommercialResult>) =>
    start(async () => {
      const r = await fn();
      setResult(r);
      if (r.ok) router.refresh();
    });

  const buttons: Array<{ label: string; onClick: () => void; tone?: 'primary' | 'quiet' }> = [];
  if (status === 'draft' && mayApprove) {
    buttons.push({
      label: 'Approve…',
      tone: 'primary',
      onClick: () => {
        const typed = window.prompt(`Approve version ${version} exactly as shown? Its document is frozen from then on.\n\nType ${version} to confirm.`);
        if (typed !== null) run(() => approveAction(id, typed));
      },
    });
  }
  if ((status === 'approved' || status === 'suspended') && mayApprove) {
    buttons.push({
      label: status === 'suspended' ? 'Put back in force…' : 'Put in force…',
      tone: 'primary',
      onClick: () => {
        const typed = window.prompt(`Put version ${version} in force? It prices every NEW quote while COMMERCIAL_POLICY_ENABLED is on; the version in force now is retired.\n\nType ${version} to confirm.`);
        if (typed !== null) run(() => activateAction(id, typed));
      },
    });
  }
  if (status === 'active' && maySuspend) {
    buttons.push({
      label: 'Suspend now…',
      onClick: () => {
        const reason = window.prompt('Suspend: the next quote is the plain Beds24 offer again. Quotes and bookings already made keep their price.\n\nWhy?');
        if (reason) run(() => suspendAction(id, reason));
      },
    });
  }
  if (status !== 'retired' && status !== 'draft' && mayApprove) {
    buttons.push({
      label: 'Retire…',
      tone: 'quiet',
      onClick: () => {
        if (window.confirm(`Retire version ${version}? Retired is final.`)) run(() => retireAction(id, status));
      },
    });
  }
  if (status === 'draft' && mayEdit) {
    buttons.push({
      label: 'Delete draft',
      tone: 'quiet',
      onClick: () => {
        if (window.confirm(`Delete draft v${version}?`)) run(() => deleteDraftAction(id));
      },
    });
  }
  if (buttons.length === 0) return null;

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {buttons.map((b) => (
          <button key={b.label} type="button" className={`bc-btn sm ${b.tone ?? ''}`} disabled={pending} onClick={b.onClick}>
            {b.label}
          </button>
        ))}
      </div>
      <ResultNotice result={result} success={(r) => (r.version ? `Version ${String(r.version)} updated.` : 'Done.')} />
    </div>
  );
}
