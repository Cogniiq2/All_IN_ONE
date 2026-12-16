import type { Metadata } from 'next';
import { requireOperator } from '@/lib/admin/auth';
import { adminPosture } from '@/lib/admin/config';
import { deployedVersion, versionLabel } from '@/lib/ops/version';
import { SCHEDULER_NOT_ENABLED, SCHEDULER_TRIGGER_ENABLED } from '@/lib/admin/automation-center';
import { KeyValue, Notice, PageHeader, Section, When } from '@/components/admin/primitives';
import { SystemTabs } from '@/components/admin/ops/ops';

export const metadata: Metadata = { title: 'Version' };
export const dynamic = 'force-dynamic';

const MODE: Record<string, string> = {
  supabase: 'Live database',
  fixture: 'Development fixtures (demo data)',
  preview: 'Preview deployment (demo data)',
  unconfigured: 'Backend not configured',
};

/**
 * Which build is answering, and what it declares itself to be. The version
 * comes from Cloudflare's free version-metadata binding; anywhere without it
 * (local development, tests) it is "unknown", never guessed from git.
 */
export default async function VersionPage() {
  await requireOperator('view', '/admin/system/version');
  const version = deployedVersion();
  const posture = adminPosture();

  return (
    <>
      <SystemTabs />
      <PageHeader eyebrow="System" title="Version" description="The deployed build and the environment it declares. States only; no configuration value is shown." />
      <Section title="Deployed build" id="build">
        <div className="pt-3">
          {version ? (
            <KeyValue
              rows={[
                ['Version', <span key="v" className="bc-mono">{versionLabel(version)}</span>],
                ['Version id', <span key="i" className="bc-mono">{version.id}</span>],
                version.tag ? ['Tag', <span key="t" className="bc-mono">{version.tag}</span>] : null,
                ['Deployed', <When key="d" value={version.deployedAt} />],
              ]}
            />
          ) : (
            <Notice tone="neutral" title="Unknown.">
              No Cloudflare version metadata on this runtime (local development, tests, or a deployment without the CF_VERSION_METADATA binding). The version is not guessed.
            </Notice>
          )}
        </div>
      </Section>
      <Section title="Environment" id="environment">
        <div className="pt-3">
          <KeyValue
            rows={[
              ['Declared environment', posture.environment],
              ['Control data', MODE[posture.mode] ?? posture.mode],
              ['Direct booking', posture.directBookingPermitted ? 'permitted' : posture.directBookingEnabled ? 'flag on, refused by the environment' : 'off'],
              ['Beds24', posture.beds24Mode],
              ['PayPal', posture.paypalMode],
              ['Scheduler (cron trigger)', SCHEDULER_TRIGGER_ENABLED ? 'enabled' : SCHEDULER_NOT_ENABLED],
              ['Configuration findings', posture.configFindings.length === 0 ? 'none' : posture.configFindings.map((f) => f.code).join(', ')],
            ]}
          />
        </div>
      </Section>
    </>
  );
}
