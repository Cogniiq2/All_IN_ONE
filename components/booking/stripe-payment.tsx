'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE CARD PAYMENT — Stripe's own Payment Element and Express Checkout.
 *
 * Mounted only on the last step, only after the nights are held, and only when
 * the guest chose card. Stripe.js is not part of any page bundle: it is
 * imported here on demand and the script itself comes from js.stripe.com, as
 * Stripe requires — so no public page loads it, and a guest who pays with
 * PayPal never does either.
 *
 * ── What this component knows ────────────────────────────────────────────
 *   the publishable key          public; identifies the merchant
 *   the PaymentIntent's client secret
 *                                lets THIS browser confirm THIS PaymentIntent;
 *                                it cannot capture, refund or read others
 *   the booking reference
 *
 * ── What it never touches ────────────────────────────────────────────────
 *   card numbers, security codes, wallet tokens — they are typed into Stripe's
 *   iframes and go to Stripe; this page cannot read them. The Apple Pay and
 *   Google Pay buttons are Stripe's Express Checkout Element, shown only where
 *   the device and domain genuinely support them — never imitations.
 *
 * ── What it does not decide ──────────────────────────────────────────────
 *   the amount (the server put it in the PaymentIntent), whether the dates are
 *   still free, whether the payment succeeded, whether the booking is confirmed.
 *
 * The PaymentIntent is created for MANUAL capture. Confirming it here only
 * authorises the card; `capturePayment` then asks OUR server, which re-reads
 * the PaymentIntent from Stripe and the hold from Beds24 before it captures
 * (lib/booking/payments.ts → revalidateBeforeCapture). The word "confirmed"
 * never appears here.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { useEffect, useRef, useState } from 'react';
import type {
  Stripe,
  StripeElements,
  StripeElementLocale,
  StripeExpressCheckoutElement,
  StripePaymentElement,
} from '@stripe/stripe-js';
import { useI18n } from '@/lib/i18n';
import { BookingRequestError, capturePayment, createPaymentOrder, fetchPaymentConfig, formatMoney } from '@/lib/booking/client';
import { CtaButton } from '@/components/ui-kit/cta';

export interface StripePaymentProps {
  reference: string;
  /** Called once the SERVER has answered the capture. Never on authorisation alone. */
  onSettled: (result: { status: string; paymentStatus: string }) => void;
  onError: (cause: unknown) => void;
  /** True while a confirmation or capture is in flight: the parent must not offer to switch method then. */
  onBusy?: (busy: boolean) => void;
}

type State = 'loading' | 'ready' | 'submitting' | 'capturing' | 'failed';

/** Where Stripe sends the guest back if a method ever needs a full redirect. */
function returnUrl(reference: string): string {
  return `${window.location.origin}/booking/return?ref=${encodeURIComponent(reference)}&provider=stripe`;
}

/**
 * A design token resolved to a concrete colour. Stripe's iframes cannot read
 * this page's CSS custom properties, so the value is computed here — the
 * Element then matches the site in either colour scheme without a second
 * palette to keep in sync.
 */
function tokenColour(token: string, fallback: string): string {
  try {
    const probe = document.createElement('span');
    probe.style.color = `hsl(var(${token}))`;
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour || fallback;
  } catch {
    return fallback;
  }
}

function token(name: string, fallback: string): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  } catch {
    return fallback;
  }
}

export function StripePayment({ reference, onSettled, onError, onBusy }: StripePaymentProps) {
  const { locale } = useI18n();
  const de = locale === 'de';
  const expressHost = useRef<HTMLDivElement | null>(null);
  const paymentHost = useRef<HTMLDivElement | null>(null);
  const session = useRef<{ stripe: Stripe; elements: StripeElements; clientSecret: string } | null>(null);
  const [state, setState] = useState<State>('loading');
  const [amount, setAmount] = useState<{ cents: number; currency: string } | null>(null);
  const [wallets, setWallets] = useState(false);
  // Stripe's own message for a declined or incomplete card, already in the
  // guest's language. Shown under the form; the guest corrects and retries
  // on the SAME PaymentIntent — no second order, no second hold.
  const [message, setMessage] = useState<string | null>(null);

  /*
   * Props mirrored into refs so the effect depends on `reference` alone: a
   * parent re-render must not tear the Elements down mid-payment.
   */
  const handlers = useRef({ onSettled, onError, onBusy });
  handlers.current = { onSettled, onError, onBusy };
  const active = useRef(true);

  useEffect(() => {
    handlers.current.onBusy?.(state === 'submitting' || state === 'capturing');
  }, [state]);

  /** Ask OUR server to capture. Stripe's answer in this browser is a prompt, not evidence. */
  const settle = async () => {
    setState('capturing');
    try {
      const result = await capturePayment(reference);
      if (active.current) handlers.current.onSettled(result);
    } catch (cause) {
      if (active.current) handlers.current.onError(cause);
    }
  };

  /** Confirm the PaymentIntent with whatever the Element collected (card or wallet). */
  const confirm = async (): Promise<'settling' | 'retry'> => {
    const current = session.current;
    if (!current) return 'retry';
    const { stripe, elements, clientSecret } = current;
    const result = await stripe.confirmPayment({
      elements,
      clientSecret,
      confirmParams: { return_url: returnUrl(reference) },
      redirect: 'if_required',
    });
    if (!active.current) return 'retry';
    if (result.error) {
      // card_error / validation_error carry a message written for the guest.
      // Anything else is ours to word, and says nothing was charged — a
      // failed confirmation authorises nothing.
      setMessage(
        result.error.type === 'card_error' || result.error.type === 'validation_error'
          ? result.error.message ?? null
          : de
          ? 'Die Zahlung konnte nicht abgeschlossen werden. Es wurde nichts abgebucht — bitte versuchen Sie es erneut.'
          : 'The payment could not be completed. Nothing has been charged — please try again.'
      );
      return 'retry';
    }
    // requires_capture is the expected answer; anything else (processing,
    // succeeded, requires_action left open) is for the server to read from
    // Stripe — it captures only an authorisation it has verified itself.
    await settle();
    return 'settling';
  };

  const pay = async () => {
    const current = session.current;
    if (!current || state !== 'ready') return;
    setMessage(null);
    setState('submitting');
    // Validates the form inside Stripe's iframe first, so an incomplete card
    // is reported in place rather than as a failed payment.
    const submitted = await current.elements.submit();
    if (!active.current) return;
    if (submitted.error) {
      setMessage(submitted.error.message ?? null);
      setState('ready');
      return;
    }
    const outcome = await confirm();
    if (outcome === 'retry' && active.current) setState('ready');
  };

  useEffect(() => {
    active.current = true;
    let express: StripeExpressCheckoutElement | undefined;
    let payment: StripePaymentElement | undefined;

    (async () => {
      try {
        const config = await fetchPaymentConfig();
        if (!config.stripe) throw new Error('stripe_js_unconfigured');
        // The server creates (or re-uses) the PaymentIntent and reads the
        // amount from the booking intent. This browser never sends one.
        const order = await createPaymentOrder(reference, 'stripe');
        if (!order.clientSecret) throw new Error('stripe_js_no_client_secret');
        if (!active.current) return;
        setAmount({ cents: order.amountCents, currency: order.currency });

        // `pure`: the script is injected only now, not as a side effect of
        // importing the module.
        const { loadStripe } = await import('@stripe/stripe-js/pure');
        const stripe = await loadStripe(config.stripe.publishableKey, { locale: locale as StripeElementLocale });
        if (!stripe) throw new Error('stripe_js_failed');
        if (!active.current || !paymentHost.current || !expressHost.current) return;

        const elements = stripe.elements({
          clientSecret: order.clientSecret,
          locale: locale as StripeElementLocale,
          appearance: {
            theme: 'stripe',
            variables: {
              colorPrimary: tokenColour('--champagne-dark', '#8a6a36'),
              colorBackground: tokenColour('--background', '#faf8f5'),
              colorText: tokenColour('--foreground', '#111418'),
              colorDanger: tokenColour('--destructive', '#b42323'),
              borderRadius: token('--radius-sm', '6px'),
              fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
              spacingUnit: '4px',
            },
          },
        });
        session.current = { stripe, elements, clientSecret: order.clientSecret };

        // Wallets first, as Stripe recommends — but only the two card wallets.
        // Link, PayPal-through-Stripe, Klarna and Amazon Pay are separate
        // decisions (delayed settlement, a second PayPal path) and stay off;
        // the PaymentIntent allows card only, so they could not settle anyway.
        express = elements.create('expressCheckout', {
          buttonHeight: 48,
          buttonType: { applePay: 'book', googlePay: 'book' },
          paymentMethods: { applePay: 'auto', googlePay: 'auto', link: 'never', paypal: 'never', amazonPay: 'never', klarna: 'never' },
          layout: { maxColumns: 1, overflow: 'never' },
        });
        express.on('ready', (event) => {
          if (active.current) setWallets(Boolean(event.availablePaymentMethods && Object.values(event.availablePaymentMethods).some(Boolean)));
        });
        express.on('loaderror', () => active.current && setWallets(false));
        express.on('confirm', async (event) => {
          setMessage(null);
          setState('submitting');
          const outcome = await confirm();
          if (outcome === 'retry') {
            event.paymentFailed({ reason: 'fail' });
            if (active.current) setState('ready');
          }
        });
        express.mount(expressHost.current);

        // The card form. Wallets are off here because the Express Checkout
        // Element above already offers them — one button per method.
        payment = elements.create('payment', {
          layout: 'tabs',
          wallets: { applePay: 'never', googlePay: 'never', link: 'never' },
        });
        payment.on('ready', () => active.current && setState('ready'));
        payment.on('loaderror', () => {
          if (!active.current) return;
          setState('failed');
          handlers.current.onError(new BookingRequestError('payment_handoff_failed'));
        });
        payment.mount(paymentHost.current);
      } catch (cause) {
        if (!active.current) return;
        setState('failed');
        // Nothing was confirmed yet, so a form that did not load charged nothing.
        // The server's own refusals keep their own wording.
        handlers.current.onError(cause instanceof BookingRequestError ? cause : new BookingRequestError('payment_handoff_failed'));
      }
    })();

    return () => {
      active.current = false;
      session.current = null;
      for (const element of [express, payment]) {
        try {
          element?.destroy();
        } catch {
          // Already gone with its container. Nothing to do.
        }
      }
    };
    // The locale is read once: re-creating the Elements mid-entry would wipe
    // what the guest typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference]);

  const busy = state === 'submitting' || state === 'capturing';

  return (
    <div className="w-full" data-payment="stripe" aria-busy={state === 'loading' || busy}>
      <div ref={expressHost} hidden={!wallets} />
      {wallets && (
        <div className="my-4 flex items-center gap-3 text-[12px]" style={{ color: 'hsl(var(--muted-foreground))' }}>
          <span className="h-px flex-1" style={{ background: 'hsl(var(--border))' }} />
          {de ? 'oder mit Karte' : 'or by card'}
          <span className="h-px flex-1" style={{ background: 'hsl(var(--border))' }} />
        </div>
      )}
      <div ref={paymentHost} />

      {message && (
        <p role="alert" className="mt-3 text-[13px]" style={{ color: 'hsl(var(--destructive))' }}>
          {message}
        </p>
      )}

      {state === 'loading' && (
        <p className="py-3 text-center text-[13px]" style={{ color: 'hsl(var(--muted-foreground))' }}>
          {de ? 'Zahlung wird vorbereitet …' : 'Preparing payment …'}
        </p>
      )}

      {(state === 'ready' || state === 'submitting') && (
        <div className="mt-5">
          <CtaButton full disabled={state !== 'ready'} onClick={pay}>
            {state === 'submitting'
              ? de ? 'Zahlung wird geprüft …' : 'Checking payment …'
              : amount
              ? de
                ? `${formatMoney(amount.cents, amount.currency, locale)} bezahlen`
                : `Pay ${formatMoney(amount.cents, amount.currency, locale)}`
              : de ? 'Bezahlen' : 'Pay'}
          </CtaButton>
        </div>
      )}

      {state === 'capturing' && (
        <p className="py-3 text-center text-[13px]" style={{ color: 'hsl(var(--muted-foreground))' }}>
          {/* "Being confirmed", never "confirmed" — only the server knows. */}
          {de
            ? 'Zahlung wird bestätigt — bitte schließen Sie dieses Fenster nicht.'
            : 'Confirming your payment — please do not close this window.'}
        </p>
      )}

      {state === 'failed' && (
        <p className="py-3 text-center text-[13px]" style={{ color: 'hsl(var(--muted-foreground))' }}>
          {de
            ? 'Die Kartenzahlung konnte nicht geladen werden. Es wurde nichts abgebucht.'
            : 'The card payment could not be loaded. Nothing has been charged.'}
        </p>
      )}
    </div>
  );
}
