import { notFound } from 'next/navigation';
import { requireOperator } from '@/lib/admin/auth';

/** Any unknown `/admin/…` path: authenticated (the layout ran) and then a 404 inside the shell. */
export default async function ControlCatchAll(): Promise<never> {
  // C-02: every page authorises itself; the layout is not a guarantee (it renders in parallel).
  await requireOperator('view', '/admin');
  notFound();
}
