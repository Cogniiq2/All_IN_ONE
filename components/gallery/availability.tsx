'use client';

import type { Availability } from '@/lib/gallery/schema';
import { G } from '@/lib/gallery/copy';
import { useG } from '@/components/gallery/primitives';

/**
 * Availability as a gallery marks it on the wall: an open circle for
 * available, half-filled for reserved, the red dot for sold, a dash for
 * not for sale. Always with the word — colour is never the only signal.
 */
const WORD = { available: G.artwork.available, reserved: G.artwork.reserved, sold: G.artwork.sold, not_for_sale: G.artwork.notForSale } as const;

export function AvailabilityMark({ availability }: { availability: Availability }) {
  const { tr } = useG();
  return (
    <span className="g-status">
      <span className={`g-dot g-dot--${availability}`} aria-hidden="true" />
      {tr(WORD[availability])}
    </span>
  );
}
