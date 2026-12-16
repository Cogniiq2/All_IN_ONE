import type { Metadata } from 'next';
import { requireOperator } from '@/lib/admin/auth';
import { can } from '@/lib/admin/permissions';
import { atelierConfig } from '@/lib/atelier/config';
import { editionsForDoor } from '@/lib/atelier/admin';
import { Notice, PageHeader, Section } from '@/components/admin/primitives';
import { DoorCheckIn } from '@/components/admin/atelier/controls';

export const metadata: Metadata = { title: 'Atelier door' };
export const dynamic = 'force-dynamic';

/**
 * Admission. Each scan is one atomic database call (atelier.check_in): two
 * phones scanning the same ticket admit it once, and every attempt —
 * admitted, duplicate, void, wrong evening, unknown — is logged.
 */
export default async function DoorPage() {
  const operator = await requireOperator('atelier.view', '/admin/atelier/check-in', { atelierDemoData: atelierConfig().preview });
  const mayCheckIn = can(operator.role, 'atelier.checkin') && !operator.preview;
  const config = atelierConfig();
  const editions = config.database.configured || config.preview ? await editionsForDoor().catch(() => []) : [];
  return (
    <>
      <PageHeader eyebrow="BoLaGio Atelier" title="Door" description="Scan the QR code on the guest’s ticket, or type the code printed under it." />
      <Section title="Check in">
        {mayCheckIn ? <DoorCheckIn editions={editions} /> : <Notice tone="neutral" title="Your role cannot admit guests">An operator or administrator works the door.</Notice>}
      </Section>
    </>
  );
}
