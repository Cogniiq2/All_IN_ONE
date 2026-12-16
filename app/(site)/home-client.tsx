'use client';

import { Hero } from '@/components/home/hero';
import { AvailabilityBand } from '@/components/home/availability-band';
import { ApartmentsSection } from '@/components/home/apartments-section';
import { TrustStrip } from '@/components/home/trust-strip';
import { DirectSection } from '@/components/home/direct-section';
import { BayreuthSection } from '@/components/home/bayreuth-section';
import { FamilySection } from '@/components/home/family-section';
import { RentalSection } from '@/components/home/rental-section';
import { AtelierSection } from '@/components/home/atelier-section';
import { ClosingSection } from '@/components/home/closing-section';

/**
 * The order a visitor actually decides in:
 *   see it → say when → evaluate it → understand why direct → picture the
 *   town → trust who is behind it → (a different need? rent instead) → act.
 *
 * ── What changed, and why ────────────────────────────────────────────────
 * Nothing was reordered. The existing six sections stand in their original
 * sequence; two were inserted, each at the only point where it belongs.
 *
 * AvailabilityBand sits directly under the hero because stating dates is the
 * first thing a short-term guest wants to do, and every section below is a
 * reason to do it. Putting it lower would mean scrolling past the offer to
 * reach the action.
 *
 * RentalSection sits late, after the trust sections and before the closing
 * CTA, because it addresses a different audience with a different journey.
 * Placing it among the apartments would ask a guest looking for three nights
 * to choose between two products; placing it after the closing CTA would bury
 * it. Prospective tenants reach it from the navigation and the hero link
 * instead — they do not have to scroll for it.
 *
 * TrustStrip sits right after the apartments, before the direct-booking
 * argument: a visitor who has just looked at the units gets four scannable
 * facts (see components/home/trust-strip.tsx) before DirectSection makes its
 * case. It is one border-to-border strip, not a new section with its own
 * heading — the facts it states are already made elsewhere on the page.
 *
 * AtelierSection (Chapter III) follows the family: the same people, a second
 * thing they make in the town. It renders nothing until the owners announce
 * the Atelier (ATELIER_SITE.announced), so the page is unchanged until then.
 * The staging preview (ATELIER_PREVIEW) shows it via `atelierVisible`; the
 * public `/` stays a static page that never reads the runtime switch.
 */
export function HomePageClient({ atelierVisible }: { atelierVisible?: boolean } = {}) {
  return (
    <>
      <Hero />
      <AvailabilityBand />
      <ApartmentsSection />
      <TrustStrip />
      <DirectSection />
      <BayreuthSection />
      <FamilySection />
      <AtelierSection visible={atelierVisible} />
      <RentalSection />
      <ClosingSection />
    </>
  );
}
