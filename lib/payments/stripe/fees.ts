import 'server-only';

/**
 * Read one Residences PaymentIntent's fee from Stripe — GET only.
 *
 * Through the existing adapter (`stripeClient()` + `stripeCall`): the pinned
 * API version, no SDK retries, the integration observation. The fee comes
 * from the expanded `latest_charge.balance_transaction`; nothing is
 * estimated (lib/reconciliation/fee-store.ts maps it). Called only by the
 * job `payments.fees`, never by the webhook, so a Stripe outage here cannot
 * fail or delay a payment.
 */

import { feeReadingFromIntent, type FeeReading, type PaymentIntentLike } from '@/lib/reconciliation/fee-store';
import { PaymentProviderError } from '@/lib/payments/provider';
import { stripeCall, stripeClient } from './client';

export async function readStripePaymentFee(paymentIntentId: string): Promise<FeeReading> {
  if (!/^pi_[A-Za-z0-9_]{3,200}$/.test(paymentIntentId)) return { state: 'unavailable', code: 'BAD_REFERENCE', retry: false };
  try {
    const intent = await stripeCall('payment_intents.retrieve(fee)', () =>
      stripeClient().paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge.balance_transaction'] }),
    );
    return feeReadingFromIntent(intent as unknown as PaymentIntentLike);
  } catch (cause) {
    if (cause instanceof PaymentProviderError) {
      if (cause.code === 'not_found') return { state: 'unavailable', code: 'PAYMENT_NOT_FOUND', retry: false };
      if (cause.code === 'unauthorized') return { state: 'unavailable', code: 'STRIPE_UNAUTHORIZED', retry: true };
      if (cause.code === 'not_configured') return { state: 'unavailable', code: 'STRIPE_NOT_CONFIGURED', retry: true };
      return { state: 'unavailable', code: 'STRIPE_REFUSED', retry: true };
    }
    // Not answered (network, timeout, 5xx): a read is always safe to repeat.
    return { state: 'unavailable', code: 'STRIPE_UNAVAILABLE', retry: true };
  }
}
