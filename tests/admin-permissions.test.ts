import { describe, expect, it } from 'vitest';
import { OPERATOR_ROLES, can, isOperatorRole } from '@/lib/admin/permissions';

describe('operator permissions', () => {
  it('lets every role view', () => {
    for (const role of OPERATOR_ROLES) expect(can(role, 'view')).toBe(true);
  });

  it('keeps writes away from viewers', () => {
    expect(can('viewer', 'reconcile_booking')).toBe(false);
    expect(can('viewer', 'run_reconciliation_pass')).toBe(false);
    expect(can('operator', 'reconcile_booking')).toBe(true);
    expect(can('operator', 'manage_operators')).toBe(false);
    expect(can('admin', 'manage_operators')).toBe(true);
  });

  it('reserves paid cancellation for administrators and keeps every completion-phase write from viewers', () => {
    for (const cap of ['cancel_unpaid_booking', 'manage_cleaning', 'requeue_automation'] as const) {
      expect(can('viewer', cap)).toBe(false);
      expect(can('operator', cap)).toBe(true);
      expect(can('admin', cap)).toBe(true);
    }
    expect(can('viewer', 'cancel_paid_booking')).toBe(false);
    expect(can('operator', 'cancel_paid_booking')).toBe(false);
    expect(can('admin', 'cancel_paid_booking')).toBe(true);
  });

  it('lets every role read enquiries and keeps enquiry and incident writes from viewers', () => {
    for (const role of OPERATOR_ROLES) expect(can(role, 'enquiries.view')).toBe(true);
    for (const cap of ['enquiries.edit', 'ops.resolve'] as const) {
      expect(can('viewer', cap)).toBe(false);
      expect(can('operator', cap)).toBe(true);
      expect(can('admin', cap)).toBe(true);
    }
  });

  it('gives an unknown or missing role nothing at all', () => {
    expect(can('superuser', 'view')).toBe(false);
    expect(can(undefined, 'view')).toBe(false);
    expect(can(null, 'reconcile_booking')).toBe(false);
    expect(isOperatorRole('root')).toBe(false);
  });
});
