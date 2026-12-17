/**
 * Operator roles and what each may do.
 *
 * Pure and small on purpose. Every server action and every protected query
 * asks `can(role, capability)` and nothing else; the answer never comes from
 * a client component, a cookie claim or a query string.
 *
 * Roles mirror the `role` check constraint on `bolagio_operators`.
 *
 * Finance capabilities are a separate family. The role model is deliberately
 * NOT widened with a fourth role: `viewer` reads (operations and finance),
 * `operator` works the finance desk (post, classify, reconcile, export) and
 * `admin` additionally holds the accountant path (lock, filed/assessed
 * stages, policy). Should a real Steuerberater login be needed, the clean
 * step is a role `accountant` granted exactly the `finance.*` family — the
 * capability names are already the seam.
 */

export const OPERATOR_ROLES = ['viewer', 'operator', 'admin'] as const;
export type OperatorRole = (typeof OPERATOR_ROLES)[number];

export type Capability =
  /** Read every operations surface. */
  | 'view'
  /** Queue and run the read-first reconciliation for one booking. */
  | 'reconcile_booking'
  /** Run one full reconciliation pass — the same one the scheduler runs. */
  | 'run_reconciliation_pass'
  /** Cancel a booking that carries NO payment evidence (the release the sweep already performs). */
  | 'cancel_unpaid_booking'
  /** Authorise the cancellation of a booking with payment evidence, recording a refund decision. Gated by configuration as well. */
  | 'cancel_paid_booking'
  /** Change a turnover's status or assignee. */
  | 'manage_cleaning'
  /** Requeue a failed guest-message delivery or a dead-lettered automation event. */
  | 'requeue_automation'
  /** Reserved: manage the operator allowlist. No UI exists for it yet. */
  | 'manage_operators'
  /* ── Finance (docs/finance/architecture.md §access) ─────────────────── */
  /** Read every finance screen (read-only, like `view`). Tighten by removing it from `viewer` if a read-only operations role must not see money. */
  | 'finance.view'
  /** Post expenses, upload documents, record minibar movements, run ingestion, import statements, link documents. */
  | 'finance.edit'
  /** Classify: tax code, category, input VAT, allocation, asset state; accept/reject reconciliation suggestions; move a period to review. */
  | 'finance.review'
  /** The accountant path: lock lines and periods, record reviewed/filed/assessed/paid tax stages, tax adjustments, unlock. */
  | 'finance.tax_review'
  /** Generate exports and management reports. */
  | 'finance.export'
  /** Change finance policy (filing frequency, Hebesatz rows, reserve policy, counterparty rules). */
  | 'finance.configure'
  /* ── Direct rates (docs/booking-platform/adr-002-commercial-pricing.md) ── */
  /** Read commercial policy versions and use the preview and simulator. */
  | 'commercial.view'
  /** Create, edit and delete DRAFT versions. A draft prices nothing. */
  | 'commercial.edit'
  /** Take the active version out of force at once — the emergency brake, so an operator has it too. */
  | 'commercial.suspend'
  /** Approve a draft, put a version in force, retire one. The owner's decision. */
  | 'commercial.approve'
  /* ── BoLaGio Atelier (docs/atelier/README.md) — its own database ─────── */
  /** Read editions, orders, check-ins, waitlist and enquiries. */
  | 'atelier.view'
  /** Draft and edit editions, people and media; work the waitlist and enquiries; send queued email. */
  | 'atelier.edit'
  /** Publish, unpublish and cancel an edition — what guests can buy. */
  | 'atelier.publish'
  /** Admit guests at the door. */
  | 'atelier.checkin'
  /** Request a refund through Stripe (also gated by ATELIER_REFUNDS_ENABLED). */
  | 'atelier.refund'
  /** Download guest lists and order CSVs. */
  | 'atelier.export'
  /* ── Enquiries (the enquiry ledger, docs/platform-audit/04 §4.6) ──────── */
  /** Read the enquiry inbox and an enquiry's timeline (contact details included). */
  | 'enquiries.view'
  /** Set an enquiry's status, owner and follow-up date; add a note. Audited. */
  | 'enquiries.edit'
  /* ── Operations (incidents, 04 §4.3.3) ────────────────────────────────── */
  /** Acknowledge and resolve incidents (a note always; a verification reference for money). */
  | 'ops.resolve'
  /** Run one safe scheduled job now from the Automation Center (lib/admin/run-now.ts). Audited, rate-limited. */
  | 'automation.run';

const GRANTS: Readonly<Record<OperatorRole, readonly Capability[]>> = {
  viewer: ['view', 'finance.view', 'commercial.view', 'atelier.view', 'enquiries.view'],
  operator: ['view', 'reconcile_booking', 'run_reconciliation_pass', 'cancel_unpaid_booking', 'manage_cleaning', 'requeue_automation',
    'finance.view', 'finance.edit', 'finance.review', 'finance.export',
    'commercial.view', 'commercial.edit', 'commercial.suspend',
    'atelier.view', 'atelier.edit', 'atelier.checkin', 'atelier.export',
    'enquiries.view', 'enquiries.edit', 'ops.resolve', 'automation.run'],
  admin: ['view', 'reconcile_booking', 'run_reconciliation_pass', 'cancel_unpaid_booking', 'cancel_paid_booking', 'manage_cleaning', 'requeue_automation', 'manage_operators',
    'finance.view', 'finance.edit', 'finance.review', 'finance.tax_review', 'finance.export', 'finance.configure',
    'commercial.view', 'commercial.edit', 'commercial.suspend', 'commercial.approve',
    'atelier.view', 'atelier.edit', 'atelier.publish', 'atelier.checkin', 'atelier.refund', 'atelier.export',
    'enquiries.view', 'enquiries.edit', 'ops.resolve', 'automation.run'],
};

export function isOperatorRole(value: unknown): value is OperatorRole {
  return typeof value === 'string' && (OPERATOR_ROLES as readonly string[]).includes(value);
}

/** Unknown roles can do nothing. A new role added in the database before this file learns it is read-only at most. */
export function can(role: string | null | undefined, capability: Capability): boolean {
  if (!isOperatorRole(role)) return false;
  return GRANTS[role].includes(capability);
}

export const ROLE_LABEL: Readonly<Record<OperatorRole, string>> = {
  viewer: 'Viewer',
  operator: 'Operator',
  admin: 'Administrator',
};
