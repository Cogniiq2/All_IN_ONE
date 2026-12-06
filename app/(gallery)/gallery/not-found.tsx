import Link from 'next/link';

/** A work that is not (or no longer) in the exhibition. German first, like the wall labels. */
export default function GalleryNotFound() {
  return (
    <main className="g-frame" style={{ minHeight: '70svh', display: 'grid', alignContent: 'center', gap: 24 }}>
      <span className="g-label g-label--quiet">Galerie 26 · 404</span>
      <h1 className="g-title" style={{ fontSize: 'clamp(2.2rem, 5vw, 4.4rem)' }}>Dieses Werk hängt hier nicht.</h1>
      <p className="g-prose">This work is not in the exhibition.</p>
      <Link href="/gallery" className="g-link g-label" style={{ justifySelf: 'start' }}>Zur Ausstellung / To the exhibition</Link>
    </main>
  );
}
