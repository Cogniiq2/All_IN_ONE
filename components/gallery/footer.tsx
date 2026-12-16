'use client';

import Link from 'next/link';
import { G } from '@/lib/gallery/copy';
import { GalleryMark, useG } from '@/components/gallery/primitives';
import { ATELIER_SITE } from '@/lib/atelier/content';

export function GalleryFooter({ operator }: { operator: string }) {
  const { tr } = useG();
  return (
    <>
      <footer className="g-footer g-frame g-small">
        <span>
          <span className="g-wordmark" style={{ fontSize: 15, color: 'var(--g-ink)' }}>
            <GalleryMark />
          </span>
          <span> · Bayreuth · {tr(G.visit.operator)} {operator}</span>
        </span>
        <nav aria-label={tr(G.footer.imprint)}>
          <Link className="g-link" href="/impressum">{tr(G.footer.imprint)}</Link>
          <Link className="g-link" href="/datenschutz">{tr(G.footer.privacy)}</Link>
          <Link className="g-link" href="/">{tr(G.nav.accommodation)}</Link>
          {ATELIER_SITE.announced && (
            <Link className="g-link" href="/atelier">BoLaGio Atelier · Drink &amp; Paint</Link>
          )}
        </nav>
      </footer>
    </>
  );
}
