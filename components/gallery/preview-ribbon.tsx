'use client';

import { G } from '@/lib/gallery/copy';
import { useG } from '@/components/gallery/primitives';

/** On every preview page: this is a private demonstration, not the exhibition. */
export function PreviewRibbon() {
  const { tr } = useG();
  // The full sentence stays in the accessibility tree on every screen size.
  return (
    <aside className="g-fixture-ribbon" aria-label={tr(G.preview.ribbon)}>
      <span className="g-ribbon-long" aria-hidden="true">{tr(G.preview.ribbon)}</span>
      <span className="g-ribbon-short" aria-hidden="true">{tr(G.preview.ribbonShort)}</span>
    </aside>
  );
}
