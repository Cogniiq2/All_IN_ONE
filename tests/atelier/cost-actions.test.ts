/**
 * WP-F — Control's cost commands on /admin/atelier/editions/[id]:
 * atelier.edit required, refused in the preview ("Preview — read-only"),
 * validated on the server, and only ever add / void / correct through the
 * database functions (which write the audit row in the same transaction).
 * There is no edit and no delete path.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
  rpcResult: (() => ({ data: { id: '00000000-0000-4000-8000-00000000c0de' }, error: null })) as (name: string) => { data: unknown; error: unknown },
  config: { preview: false, database: { configured: true } },
  operator: { ok: true, operator: { email: 'operator@example.invalid' } } as unknown,
  revalidated: [] as string[],
}));

vi.mock('@/lib/atelier/db', () => ({
  atelierDb: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      h.rpcs.push({ name, args });
      return h.rpcResult(name);
    },
    from: () => {
      throw new Error('cost commands never touch a table directly');
    },
  }),
  isAtelierDbConfigured: () => true,
}));
vi.mock('@/lib/atelier/config', () => ({ atelierConfig: () => h.config }));
vi.mock('@/lib/admin/auth', () => ({ operatorFor: vi.fn(async () => h.operator) }));
vi.mock('next/cache', () => ({ revalidatePath: (p: string) => h.revalidated.push(p) }));
vi.mock('@/lib/atelier/email/outbox', () => ({ deliverPendingEmails: async () => ({ sent: 0, deferred: 0, failed: 0 }) }));
vi.mock('@/lib/atelier/stripe', () => ({ createRefund: vi.fn(), expireCheckoutSession: vi.fn() }));

import * as actions from '@/lib/atelier/admin-actions';
import { addEditionCostAction, correctEditionCostAction, voidEditionCostAction } from '@/lib/atelier/admin-actions';
import { operatorFor } from '@/lib/admin/auth';

const EDITION = '00000000-0000-4000-8000-00000000a001';
const COST = '00000000-0000-4000-8000-00000000c001';
const form = (o: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, v);
  return fd;
};
const add = { edition_id: EDITION, category: 'materials', kind: 'actual', amount: '108,50', supplier: 'Demo Bedarf', document_ref: 'RE-2027-001' };

beforeEach(() => {
  h.rpcs.length = 0;
  h.revalidated.length = 0;
  h.config = { preview: false, database: { configured: true } };
  h.operator = { ok: true, operator: { email: 'operator@example.invalid' } };
  h.rpcResult = () => ({ data: { id: '00000000-0000-4000-8000-00000000c0de' }, error: null });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('cost commands', () => {
  it('need atelier.edit', async () => {
    await addEditionCostAction(form(add));
    expect(operatorFor).toHaveBeenCalledWith('atelier.edit');
    h.operator = { ok: false, reason: 'forbidden' };
    expect(await addEditionCostAction(form(add))).toEqual({ ok: false, reason: 'forbidden' });
    expect(await voidEditionCostAction(form({ edition_id: EDITION, cost_id: COST, reason: 'entered twice' }))).toEqual({ ok: false, reason: 'forbidden' });
  });

  it('are refused in the preview — read-only, nothing saved', async () => {
    h.config = { preview: true, database: { configured: false } };
    for (const r of [
      await addEditionCostAction(form(add)),
      await voidEditionCostAction(form({ edition_id: EDITION, cost_id: COST, reason: 'entered twice' })),
      await correctEditionCostAction(form({ ...add, cost_id: COST, reason: 'delivery missing' })),
    ]) {
      expect(r).toEqual({ ok: false, reason: 'preview', detail: 'Preview — read-only. Nothing was saved.' });
    }
    h.config = { preview: false, database: { configured: true } };
    h.operator = { ok: false, reason: 'preview' };
    expect(await addEditionCostAction(form(add))).toMatchObject({ ok: false, reason: 'preview', detail: expect.stringMatching(/read-only/) });
    expect(h.rpcs).toEqual([]);
  });

  it('add through atelier.add_edition_cost with integer cents and no invented VAT', async () => {
    expect(await addEditionCostAction(form(add))).toEqual({ ok: true, id: '00000000-0000-4000-8000-00000000c0de' });
    expect(h.rpcs).toEqual([{
      name: 'add_edition_cost',
      args: { p_edition_id: EDITION, p_category: 'materials', p_kind: 'actual', p_amount_cents: 10850, p_vat_rate_bp: null, p_supplier: 'Demo Bedarf', p_document_ref: 'RE-2027-001', p_note: null, p_operator: 'operator@example.invalid' },
    }]);
    expect(h.revalidated).toContain(`/admin/atelier/editions/${EDITION}`);
  });

  it('void and correct with a reason and the operator — never an edit or a delete', async () => {
    expect(await voidEditionCostAction(form({ edition_id: EDITION, cost_id: COST, reason: 'entered twice' }))).toEqual({ ok: true });
    expect(await correctEditionCostAction(form({ ...add, amount: '119', cost_id: COST, reason: 'delivery missing' }))).toMatchObject({ ok: true });
    expect(h.rpcs.map((r) => r.name)).toEqual(['void_edition_cost', 'correct_edition_cost']);
    expect(h.rpcs[0].args).toEqual({ p_cost_id: COST, p_reason: 'entered twice', p_operator: 'operator@example.invalid' });
    expect(h.rpcs[1].args).toMatchObject({ p_cost_id: COST, p_reason: 'delivery missing', p_operator: 'operator@example.invalid', p_amount_cents: 11900 });
    expect(Object.keys(actions).filter((k) => /cost/i.test(k)).sort()).toEqual(['addEditionCostAction', 'correctEditionCostAction', 'voidEditionCostAction']);
  });

  it('validate on the server before anything reaches the database', async () => {
    expect(await addEditionCostAction(form({ ...add, edition_id: 'not-a-uuid' }))).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await addEditionCostAction(form({ ...add, amount: '-3' }))).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await addEditionCostAction(form({ ...add, category: 'other_stuff' }))).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await voidEditionCostAction(form({ edition_id: EDITION, cost_id: COST, reason: ' ' }))).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await correctEditionCostAction(form({ ...add, cost_id: COST, reason: '' }))).toMatchObject({ ok: false, reason: 'invalid' });
    expect(h.rpcs).toEqual([]);
  });

  it('turn the database refusals into words', async () => {
    h.rpcResult = () => ({ data: null, error: { code: 'P0001', message: 'atelier:cost_already_voided' } });
    expect(await voidEditionCostAction(form({ edition_id: EDITION, cost_id: COST, reason: 'entered twice' }))).toMatchObject({ ok: false, reason: 'refused', detail: expect.stringMatching(/voided/i) });
    h.rpcResult = () => ({ data: null, error: { code: 'P0001', message: 'atelier:cost_not_found' } });
    expect(await correctEditionCostAction(form({ ...add, cost_id: COST, reason: 'wrong amount' }))).toMatchObject({ ok: false, reason: 'refused' });
  });
});
