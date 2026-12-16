import { requireOperator } from '@/lib/admin/auth';
import { atelierConfig, salesClosedReason } from '@/lib/atelier/config';
import { Notice } from '@/components/admin/primitives';
import { AtelierTabs } from '@/components/admin/atelier/controls';

/**
 * BoLaGio Atelier inside Control. A separate business area with its OWN
 * database and Stripe account; nothing here reads or writes accommodation
 * data. The capability is checked again by every page and action.
 */
export default async function AtelierLayout({ children }: { children: React.ReactNode }) {
  await requireOperator('atelier.view', '/admin/atelier');
  const config = atelierConfig();
  const closed = salesClosedReason(config);
  return (
    <>
      <AtelierTabs />
      {!config.database.configured ? (
        <Notice tone="caution" title="The Atelier database is not connected on this deployment">
          Set ATELIER_SUPABASE_URL and ATELIER_SUPABASE_SERVICE_ROLE_KEY for the Atelier’s own Supabase project (docs/atelier/operations.md). It must not be
          the accommodation project — the deployment refuses that.
        </Notice>
      ) : (
        <Notice tone={config.salesPermitted ? (config.stripe.mode === 'live' ? 'positive' : 'progress') : 'neutral'} title={config.salesPermitted ? `Ticket sales are open (${config.stripe.mode === 'live' ? 'LIVE payments' : 'Stripe test mode'})` : 'Ticket sales are closed on this deployment'}>
          {config.salesPermitted
            ? `Published evenings with free seats can be bought. Refunds from Control: ${config.refundsEnabled ? 'on' : 'off (ATELIER_REFUNDS_ENABLED)'}. Email: ${config.email.transport === 'resend' ? 'sending' : 'queued only (ATELIER_EMAIL_TRANSPORT)'}.`
            : `Guests see the evenings and can join the waitlist; nobody can pay. Reason: ${closed}.`}
        </Notice>
      )}
      {children}
    </>
  );
}
