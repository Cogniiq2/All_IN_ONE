'use client';

import Link from 'next/link';
import { G } from '@/lib/gallery/copy';
import { useG } from '@/components/gallery/primitives';

export function GalleryFooter({ operator, ribbon }: { operator: string; ribbon: boolean }) {
  const { tr } = useG();
  return (
    <>
      <footer className="g-footer g-frame g-small">
        <span>
          <span className="g-wordmark" style={{ fontSize: 15, color: 'var(--g-ink)' }}>
            <i>Galerie</i>
            <b>26</b>
          </span>
          <span> · Bayreuth · {tr(G.visit.operator)} {operator}</span>
        </span>
        <nav aria-label={tr(G.footer.imprint)}>
          <Link className="g-link" href="/impressum">{tr(G.footer.imprint)}</Link>
          <Link className="g-link" href="/datenschutz">{tr(G.footer.privacy)}</Link>
          <Link className="g-link" href="/">{tr(G.nav.accommodation)}</Link>
        </nav>
      </footer>
      {ribbon && <aside className="g-fixture-ribbon" aria-label="Testdaten">{tr(G.notices.fixtures)}</aside>}
    </>
  );
}
