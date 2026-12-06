'use client';

import type { Availability } from '@/lib/gallery/types';
import { G } from '@/lib/gallery/copy';
import { useG } from '@/components/gallery/primitives';

/**
 * Availability as a gallery marks it on the wall: an open circle for
 * available, a half-filled one for reserved, the red dot for sold. Always
 * with the word — colour is never the only signal.
 */
export function AvailabilityMark({ availability }: { availability: Availability }) {
  const { tr } = useG();
  const word = availability === 'sold' ? G.artwork.sold : availability === 'reserved' ? G.artwork.reserved : G.artwork.available;
  return (
    <span className="g-status">
      <span className={`g-dot g-dot--${availability}`} aria-hidden="true" />
      {tr(word)}
    </span>
  );
}
