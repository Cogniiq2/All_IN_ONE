import type { Metadata, Viewport } from 'next';
import { Newsreader, Archivo } from 'next/font/google';
import { I18nProvider } from '@/lib/i18n';
import { GALLERY } from '@/lib/gallery/content';
import { usingFixtures } from '@/lib/gallery/source';
import { GalleryFooter } from '@/components/gallery/footer';
import './gallery.css';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — the gallery's own layout.
 *
 * A route group of its own, like BoLaGio Control: it does not inherit the
 * accommodation website's navigation, footer, providers or modals, and the
 * website does not inherit anything from here. Its two typefaces are loaded
 * only on gallery pages (self-hosted by next/font, no request to Google).
 *
 *   Newsreader  titles, display and reading text — optical sizes 6–72
 *   Archivo     facts, labels, numbers — width axis for the condensed figures
 * ══════════════════════════════════════════════════════════════════════════
 */
const serif = Newsreader({
  subsets: ['latin'], // German (ä ö ü ß) is in the latin subset; latin-ext would double the download
  style: ['normal', 'italic'],
  axes: ['opsz'],
  variable: '--g-font-serif',
  display: 'swap',
});
const sans = Archivo({
  subsets: ['latin'], // German (ä ö ü ß) is in the latin subset; latin-ext would double the download
  axes: ['wdth'],
  variable: '--g-font-sans',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'Galerie 26 — Bayreuth',
    template: '%s — Galerie 26, Bayreuth',
  },
  description: 'Galerie 26 in Bayreuth zeigt Originale. Aktuelle Ausstellung: Malerei von Milan Marin.',
  // Not indexed until the owners approve the launch (lib/gallery/content.ts).
  robots: GALLERY.indexable ? { index: true, follow: true } : { index: false, follow: true },
  alternates: { canonical: '/gallery' },
  openGraph: {
    type: 'website',
    locale: 'de_DE',
    siteName: 'Galerie 26 — Bayreuth',
    title: 'Galerie 26 — Bayreuth',
    description: 'Originale in Bayreuth. Aktuelle Ausstellung: Malerei von Milan Marin.',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#f1efea',
};

/**
 * Runs before first paint. Marks that JS runs (only then may reveals hide
 * content), and plays the opening once per browser session, on the
 * exhibition page, unless the visitor prefers reduced motion. The class is
 * removed after the opening so returning to the page later never replays it.
 */
const BOOT = `(function(){try{var d=document.documentElement;d.classList.add('g26-js');var k='g26-entered';if(location.pathname.replace(/\\/$/,'')==='/gallery'&&!sessionStorage.getItem(k)&&!matchMedia('(prefers-reduced-motion: reduce)').matches){d.classList.add('g26-intro');setTimeout(function(){d.classList.remove('g26-intro')},1800)}sessionStorage.setItem(k,'1')}catch(e){}})();`;

export default function GalleryLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`g26 ${serif.variable} ${sans.variable}`}>
      <script dangerouslySetInnerHTML={{ __html: BOOT }} />
      <I18nProvider>
        {children}
        <GalleryFooter operator={GALLERY.operator} ribbon={usingFixtures()} />
      </I18nProvider>
    </div>
  );
}
