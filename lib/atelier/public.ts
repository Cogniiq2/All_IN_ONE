import 'server-only';
import { atelierConfig } from './config';
import { getSetting, listFormats, listPublicEditions } from './repository';
import { termsHref } from './terms';
import type { FormatView, PublicEdition } from './types';

export interface AtelierPublicData {
  editions: PublicEdition[];
  formats: FormatView[];
  /** Proposed private prices (cents), only when the owners published them. */
  privatePrices: Record<string, number> | null;
  /** Sales permitted by configuration AND the ticket conditions are published. */
  salesOpen: boolean;
  /** Where the ticket conditions are published (`sales.terms_url`), or null. */
  termsHref: string | null;
  /** Staging only: labelled placeholder media may be shown. */
  placeholders: boolean;
  /** True when the Atelier database answered. False → empty states, never invented data. */
  connected: boolean;
  /**
   * Staging preview (lib/atelier/preview.ts): the editions are labelled
   * demonstration data. Forms render but send nothing; checkout is a
   * walkthrough that never reaches Stripe. Never true in production.
   */
  preview: boolean;
}

/**
 * What every public Atelier page reads. A database error degrades to the
 * honest empty state (no dates, waitlist) and is logged — it never renders
 * a fabricated edition and never throws a 500 at a visitor.
 */
export async function loadAtelierPublic(): Promise<AtelierPublicData> {
  const config = atelierConfig();
  const base = { salesOpen: false, termsHref: null, placeholders: config.placeholderMedia, preview: config.preview };
  if (config.preview) {
    // Demonstration data only. No database exists, so nothing can be written; sales stay closed.
    const [editions, formats] = await Promise.all([listPublicEditions(true), listFormats()]);
    return { ...base, editions, formats, privatePrices: null, connected: false };
  }
  if (!config.database.configured) return { ...base, editions: [], formats: [], privatePrices: null, connected: false };
  try {
    const [editions, formats, published, prices, terms] = await Promise.all([
      listPublicEditions(config.placeholderMedia),
      listFormats(),
      getSetting<boolean>('private.prices_published'),
      getSetting<Record<string, number>>('private.proposed_prices'),
      getSetting<string>('sales.terms_url'),
    ]);
    const href = termsHref(terms);
    return {
      ...base,
      salesOpen: config.salesPermitted && href !== null,
      termsHref: href,
      editions,
      formats,
      privatePrices: published === true && prices ? prices : null,
      connected: true,
    };
  } catch (cause) {
    console.error('[atelier] public load failed', cause instanceof Error ? cause.name : 'unknown');
    return { ...base, editions: [], formats: [], privatePrices: null, connected: false };
  }
}
