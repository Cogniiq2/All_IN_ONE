import { requireOperator } from '@/lib/admin/auth';
import { atelierConfig, salesClosedReason } from '@/lib/atelier/config';
import { getSetting } from '@/lib/atelier/repository';
import { termsHref } from '@/lib/atelier/terms';
import { Notice } from '@/components/admin/primitives';
import { AtelierTabs } from '@/components/admin/atelier/controls';

/**
 * BoLaGio Atelier inside Control. A separate business area with its OWN
 * database and Stripe account; nothing here reads or writes accommodation
 * data. The capability is checked again by every page and action.
 */
export default async function AtelierLayout({ children }: { children: React.ReactNode }) {
  await requireOperator('atelier.view', '/admin/atelier', { atelierDemoData: atelierConfig().preview });
  const config = atelierConfig();
  const closed = salesClosedReason(config);
  // Checkout also refuses without published ticket conditions (lib/atelier/terms.ts).
  let termsReady = false;
  if (config.database.configured) {
    try {
      const [version, url] = await Promise.all([getSetting<string>('sales.terms_version'), getSetting<string>('sales.terms_url')]);
      termsReady = typeof version === 'string' && version.length > 0 && termsHref(url) !== null;
    } catch {
      termsReady = false;
    }
  }
  const open = config.salesPermitted && termsReady;
  const reason = config.salesPermitted ? 'the ticket conditions are not published (settings sales.terms_version and sales.terms_url)' : closed;
  return (
    <>
      <AtelierTabs />
      {config.preview ? (
        <Notice tone="caution" title="Staging preview — demonstration data, nothing here is real">
          ATELIER_PREVIEW is on and no Atelier database is connected. Evenings, orders and guests below are labelled examples (lib/atelier/preview.ts).
          Every command is refused, nothing is stored, no email or payment can start. Production refuses this mode.
        </Notice>
      ) : !config.database.configured ? (
        <Notice tone="caution" title="The Atelier database is not connected on this deployment">
          Set ATELIER_SUPABASE_URL and ATELIER_SUPABASE_SERVICE_ROLE_KEY for the Atelier’s own Supabase project (docs/atelier/operations.md). It must not be
          the accommodation project — the deployment refuses that.
        </Notice>
      ) : (
        <Notice tone={open ? (config.stripe.mode === 'live' ? 'positive' : 'progress') : 'neutral'} title={open ? `Ticket sales are open (${config.stripe.mode === 'live' ? 'LIVE payments' : 'Stripe test mode'})` : 'Ticket sales are closed on this deployment'}>
          {open
            ? `Published evenings with free seats can be bought. Refunds from Control: ${config.refundsEnabled ? 'on' : 'off (ATELIER_REFUNDS_ENABLED)'}. Email: ${config.email.transport === 'resend' ? 'sending' : 'queued only (ATELIER_EMAIL_TRANSPORT)'}.`
            : `Guests see the evenings and can join the waitlist; nobody can pay. Reason: ${reason}.`}
        </Notice>
      )}
      {children}
    </>
  );
}
