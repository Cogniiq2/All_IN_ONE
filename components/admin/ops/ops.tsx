import type { ReactNode } from 'react';
import type { LoadState } from '@/lib/admin/load-state';
import { PREVIEW_LABEL } from '@/lib/ops/preview';
import { PageTabs } from '@/components/admin/shell/page-tabs';
import { ErrorNotice, Notice, When } from '@/components/admin/primitives';

/**
 * Shared furniture for the operations screens (System, Enquiries, Atelier
 * orders, Automations). Server-safe: no state, no client hooks.
 */

/* ── System sections ───────────────────────────────────────────────── */

export const SYSTEM_TABS: Array<{ href: string; label: string; exact?: boolean }> = [
  { href: '/admin/system', label: 'Overview', exact: true },
  { href: '/admin/system/health', label: 'Health' },
  { href: '/admin/system/incidents', label: 'Incidents' },
  { href: '/admin/system/inbound', label: 'Inbound' },
  { href: '/admin/system/communications', label: 'Communications' },
  { href: '/admin/system/emails', label: 'Email gallery' },
  { href: '/admin/system/audit', label: 'Audit' },
  { href: '/admin/system/version', label: 'Version' },
  { href: '/admin/automations', label: 'Automations' },
];

export function SystemTabs() {
  return <PageTabs tabs={SYSTEM_TABS} label="System sections" />;
}

/* ── Data provenance ───────────────────────────────────────────────── */

/** Shown on every screen whose data is synthetic (fixture / preview). */
export function DemoNotice({ demo, children }: { demo: boolean; children?: ReactNode }) {
  if (!demo) return null;
  return (
    <div className="mb-6">
      <Notice tone="caution" icon="warn" title={`${PREVIEW_LABEL.en} · ${PREVIEW_LABEL.de}.`}>
        Synthetic examples so the screen can be reviewed. No real guest, payment or delivery appears here, and every change is refused. {children}
      </Notice>
    </div>
  );
}

/**
 * A state that is not `ok`, said plainly. "Awaiting infrastructure" and
 * "unknown" are never drawn in a healthy tone (O-01).
 */
export function StateNotice({ state, subject }: { state: LoadState<unknown>; subject: string }) {
  if (state.state === 'ok') return null;
  if (state.state === 'awaiting_infrastructure') {
    return (
      <Notice tone="muted" title="Awaiting infrastructure.">
        {subject} needs {state.what}, which is not installed on this database yet. Nothing is measured, so nothing is shown as healthy or empty.
      </Notice>
    );
  }
  if (state.state === 'unknown') {
    return (
      <Notice tone="neutral" title="Unknown.">
        {subject}: {state.reason}
      </Notice>
    );
  }
  return (
    <ErrorNotice title={`${subject} could not be loaded.`} tone="caution">
      {state.error}
    </ErrorNotice>
  );
}

const STATE_BADGE: Record<Exclude<LoadState<unknown>['state'], 'ok'>, { label: string; tone: string }> = {
  awaiting_infrastructure: { label: 'Awaiting infrastructure', tone: 'muted' },
  unknown: { label: 'Unknown', tone: 'neutral' },
  error: { label: 'Not readable', tone: 'critical' },
};

/** A compact badge for a LoadState that is not `ok` (tables, counts). */
export function StateBadge({ state }: { state: LoadState<unknown> }) {
  if (state.state === 'ok') return null;
  const b = STATE_BADGE[state.state];
  const title = state.state === 'awaiting_infrastructure' ? `Needs ${state.what}` : state.state === 'unknown' ? state.reason : state.error;
  return (
    <span className="bc-badge ghost" data-tone={b.tone} title={title}>
      {b.label}
    </span>
  );
}

export function ToneBadge({ label, tone, title, ghost }: { label: string; tone: string; title?: string; ghost?: boolean }) {
  return (
    <span className={`bc-badge ${ghost ? 'ghost' : ''}`} data-tone={tone} title={title}>
      {label}
    </span>
  );
}

/* ── Timeline ──────────────────────────────────────────────────────── */

export interface TimelineItem {
  at: string;
  actor: string;
  title: string;
  detail?: string;
  tone: string;
}

export function Timeline({ entries, empty }: { entries: TimelineItem[]; empty: string }) {
  if (entries.length === 0) return <Notice tone="neutral">{empty}</Notice>;
  return (
    <ol className="bc-timeline bc-ops-timeline">
      {entries.map((e, i) => (
        <li key={`${e.at}-${i}`} className="bc-tl-item" data-tone={e.tone}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span style={{ fontWeight: 500 }}>{e.title}</span>
            <span className="bc-meta">{e.actor}</span>
            <span className="bc-meta ml-auto whitespace-nowrap">
              <When value={e.at} />
            </span>
          </div>
          {e.detail && <div className="bc-meta bc-ops-wrap">{e.detail}</div>}
        </li>
      ))}
    </ol>
  );
}
