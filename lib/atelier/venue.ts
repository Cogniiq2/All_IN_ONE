/**
 * The Atelier's venue — from the owners' Chapter III brief (Schulstraße 1,
 * 95444 Bayreuth, Galerie 26). Operator: BoLaGio GmbH. Nothing else is
 * asserted here: no phone, no opening hours, no geo coordinates (unverified).
 */
export const ATELIER_VENUE = {
  name: 'BoLaGio Atelier · Galerie 26',
  street: 'Schulstraße 1',
  postalCode: '95444',
  city: 'Bayreuth',
  country: 'DE',
  operator: 'BoLaGio GmbH',
  /** A search link — no tracking parameters, no embedded map. */
  mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Schulstra%C3%9Fe+1%2C+95444+Bayreuth',
} as const;

export const venueLine = `${ATELIER_VENUE.street}, ${ATELIER_VENUE.postalCode} ${ATELIER_VENUE.city}`;
