/**
 * The owner's margin simulator — ESTIMATES, never booked figures.
 *
 * Compares, for one hypothetical stay, what BoLaGio would keep from a
 * Booking.com booking and from a direct booking (public and member) under a
 * policy version. Every fee here is an ASSUMPTION the owner types in (the
 * commission from the Booking.com contract, the card fee from the payment
 * provider's price list); nothing is read from a provider and nothing is
 * stored. The OTA price is assumed equal to the Beds24 offer — true only if no
 * channel multiplier is set (decision D-02).
 *
 * Pure and integer-only: the reduction comes from the policy engine itself,
 * so the simulator cannot disagree with what a guest would be charged.
 */

import { evaluateCommercialPolicy, type PolicyDocument } from '@/lib/pricing/commercial-policy';

export interface SimulationInput {
  document: PolicyDocument | null;
  unitSlug: string;
  checkIn: string;
  nights: number;
  /** The Beds24 accommodation price for the whole stay, in cents. */
  listCents: number;
  /** OTA commission, basis points (assumption). */
  otaCommissionBps: number;
  /** Card / wallet fee, basis points of the amount charged (assumption). */
  cardFeeBps: number;
  /** Card / wallet fixed fee per payment, cents (assumption). */
  cardFixedCents: number;
}

export interface SimulationRow {
  channel: 'ota' | 'direct_public' | 'direct_member';
  guestPaysCents: number;
  reductionCents: number;
  feesCents: number;
  keepsCents: number;
  /** keeps − OTA keeps. */
  versusOtaCents: number;
  /** Why no reduction applied, when none did. */
  note?: string;
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** round-half-up of value × bps / 10 000, in integers. */
function share(cents: number, bps: number): number {
  return Math.floor((cents * bps + 5_000) / 10_000);
}

export function simulateMargins(input: SimulationInput): SimulationRow[] {
  const { listCents } = input;
  const otaFees = share(listCents, input.otaCommissionBps);
  const otaKeeps = listCents - otaFees;
  const rows: SimulationRow[] = [
    { channel: 'ota', guestPaysCents: listCents, reductionCents: 0, feesCents: otaFees, keepsCents: otaKeeps, versusOtaCents: 0 },
  ];

  for (const member of [false, true]) {
    const evaluation = input.document
      ? evaluateCommercialPolicy(
          input.document,
          {
            unitSlug: input.unitSlug,
            checkIn: input.checkIn,
            checkOut: addDays(input.checkIn, input.nights),
            nights: input.nights,
            currency: 'EUR',
            referenceCents: listCents,
          },
          { member }
        )
      : null;
    const reduction = evaluation?.reductionCents ?? 0;
    const pays = listCents - reduction;
    const fees = pays > 0 ? share(pays, input.cardFeeBps) + input.cardFixedCents : 0;
    const keeps = pays - fees;
    const tierEval = member ? evaluation?.memberEvaluation : evaluation?.publicEvaluation;
    rows.push({
      channel: member ? 'direct_member' : 'direct_public',
      guestPaysCents: pays,
      reductionCents: reduction,
      feesCents: fees,
      keepsCents: keeps,
      versusOtaCents: keeps - otaKeeps,
      note: !evaluation ? 'no version selected' : reduction === 0 && tierEval?.reason ? tierEval.period ?? tierEval.reason : undefined,
    });
  }
  return rows;
}
