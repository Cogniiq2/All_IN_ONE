import 'server-only';
import { atelierConfig } from './config';
import { getSetting, listFormats, listPublicEditions } from './repository';
import type { FormatView, PublicEdition } from './types';

export interface AtelierPublicData {
  editions: PublicEdition[];
  formats: FormatView[];
  /** Proposed private prices (cents), only when the owners published them. */
  privatePrices: Record<string, number> | null;
  salesOpen: boolean;
  /** Staging only: labelled placeholder media may be shown. */
  placeholders: boolean;
  /** True when the Atelier database answered. False → empty states, never invented data. */
  connected: boolean;
}

/**
 * What every public Atelier page reads. A database error degrades to the
 * honest empty state (no dates, waitlist) and is logged — it never renders
 * a fabricated edition and never throws a 500 at a visitor.
 */
export async function loadAtelierPublic(): Promise<AtelierPublicData> {
  const config = atelierConfig();
  const base = { salesOpen: config.salesPermitted, placeholders: config.placeholderMedia };
  if (!config.database.configured) return { ...base, editions: [], formats: [], privatePrices: null, connected: false };
  try {
    const [editions, formats, published, prices] = await Promise.all([
      listPublicEditions(config.placeholderMedia),
      listFormats(),
      getSetting<boolean>('private.prices_published'),
      getSetting<Record<string, number>>('private.proposed_prices'),
    ]);
    return { ...base, editions, formats, privatePrices: published === true && prices ? prices : null, connected: true };
  } catch (cause) {
    console.error('[atelier] public load failed', cause instanceof Error ? cause.name : 'unknown');
    return { ...base, editions: [], formats: [], privatePrices: null, connected: false };
  }
}
