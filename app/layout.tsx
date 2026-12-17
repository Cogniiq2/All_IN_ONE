import './globals.css';
import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { SITE_URL, brand } from '@/lib/content/brand';
import { SHARE_IMAGE, SITE_ICONS } from '@/lib/content/media';

/**
 * Fonts are committed to the repository (app/fonts, SIL OFL 1.1) and served from
 * our own origin. They are the exact Latin files next/font/google used to download
 * at build time (Inter 4.001, Playfair Display 1.203, variable weight axis): the
 * download made every build depend on fonts.googleapis.com and failed CI and
 * Workers Builds whenever that fetch broke. The Latin subset covers German and
 * English including €, typographic quotes and dashes; other scripts fall back to
 * the metric-matched local fallback. Never reintroduce an external font @import:
 * it sent every visitor's IP to Google before consent and blocked first paint.
 */
const playfair = localFont({
  src: [{ path: './fonts/playfair-display-latin.woff2', weight: '400 600', style: 'normal' }],
  variable: '--font-serif',
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
});

const inter = localFont({
  src: [{ path: './fonts/inter-latin.woff2', weight: '300 600', style: 'normal' }],
  variable: '--font-sans',
  display: 'swap',
  adjustFontFallback: 'Arial',
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'BoLaGio — Familiengeführte Apartments in Bayreuth',
    template: '%s | BoLaGio Bayreuth',
  },
  description:
    'BoLaGio vermietet familiengeführte Apartments in der Bayreuther Innenstadt. Direkte Anfrage, persönliche Betreuung, keine Plattform dazwischen.',
  keywords: [
    // Accommodation (short-term) …
    'Apartment Bayreuth',
    'Ferienwohnung Bayreuth',
    'Unterkunft Bayreuth Innenstadt',
    'Bayreuth Festspiele Unterkunft',
    'BoLaGio Bayreuth',
    'Wohnung auf Zeit Bayreuth',
    // … and conventional rental (long-term). Kept as distinct terms rather
    // than blended: the two searches have different intent.
    'Wohnung mieten Bayreuth',
    'Gewerbefläche mieten Bayreuth',
    'Ladenfläche Bayreuth',
  ],
  applicationName: brand.name,
  authors: [{ name: brand.name }],
  creator: brand.name,
  publisher: brand.name,
  category: 'travel',
  openGraph: {
    type: 'website',
    locale: 'de_DE',
    alternateLocale: ['en_US'],
    siteName: `${brand.name} — ${brand.city}`,
    title: 'BoLaGio — Familiengeführte Apartments in Bayreuth',
    description:
      'Familiengeführte Apartments in der Bayreuther Innenstadt. Direkt anfragen, persönlich betreut.',
    url: SITE_URL,
    images: [SHARE_IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'BoLaGio — Familiengeführte Apartments in Bayreuth',
    description: 'Familiengeführte Apartments in der Bayreuther Innenstadt.',
    images: [SHARE_IMAGE],
  },
  icons: SITE_ICONS,
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-snippet': -1,
      'max-image-preview': 'large',
    },
  },
  alternates: {
    canonical: SITE_URL,
  },
};

/**
 * The root layout carries only what EVERY surface shares: the document, the
 * self-hosted fonts and the default metadata.
 *
 * The public website's providers, navigation, footer, modals and JSON-LD live
 * in `app/(site)/layout.tsx`; BoLaGio Control has its own shell under
 * `app/(admin)/admin/layout.tsx`. Neither inherits the other's chrome, so the
 * operations interface cannot ship the marketing providers and the marketing
 * site cannot ship the operations shell.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="de"
      suppressHydrationWarning
      className={`${playfair.variable} ${inter.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
