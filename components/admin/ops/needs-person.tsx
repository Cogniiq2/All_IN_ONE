import Link from 'next/link';
import type { NeedsPersonRow } from '@/lib/admin/needs-person';
import { ToneBadge } from '@/components/admin/ops/ops';

const STATE_LABEL: Record<NeedsPersonRow['state'], { label: string; tone: string } | null> = {
  measured: null,
  awaiting_infrastructure: { label: 'Awaiting infrastructure', tone: 'muted' },
  unknown: { label: 'Unknown', tone: 'neutral' },
  error: { label: 'Not readable', tone: 'critical' },
};

/**
 * The overview's operations line: five counts, each a link to where it is
 * handled. An unmeasured count shows why, never a zero (O-01).
 */
export function NeedsPersonList({ rows }: { rows: NeedsPersonRow[] }) {
  return (
    <div className="bc-rows bc-panel" style={{ padding: '0 4px' }}>
      {rows.map((r) => {
        const state = STATE_LABEL[r.state];
        return (
          <Link key={r.key} href={r.href} className="bc-row-link" style={{ margin: 0 }}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="bc-ops-count" data-tone={r.count === null ? 'muted' : r.tone} aria-label={r.count === null ? 'not measured' : `${r.count}`}>
                {r.count === null ? '—' : r.count}
              </span>
              <span style={{ fontWeight: 500 }}>{r.label}</span>
              {state && <ToneBadge label={state.label} tone={state.tone} ghost title={r.stateNote ?? undefined} />}
              {r.demo && <ToneBadge label="Preview · demo data" tone="caution" ghost />}
              {r.note && <span className="bc-meta bc-ops-wrap">{r.note}</span>}
            </div>
            {r.stateNote && r.state !== 'measured' && <div className="bc-meta mt-0.5 bc-ops-wrap">{r.stateNote}</div>}
          </Link>
        );
      })}
    </div>
  );
}
