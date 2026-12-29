/**
 * What the Schulstraße flight shows, and which picture stands for what.
 *
 * Names, positioning and highlights are NOT here: they come from
 * lib/content/apartments.ts and lib/content/property-facts.ts by slug, so the
 * flight can never say something about an apartment that its card does not.
 *
 * Floors are read from the owners' floor plans, which are titled
 * "2. Obergeschoss" (Apartment II) and "Dachgeschoss" (Apartment I).
 *
 * The floor area is deliberately not shown. apartments.ts carries "ca. 120 m²"
 * as a working figure, but the room sizes on those same plans add up to about
 * 104 m² (II) and 94 m² (I). NEEDS CONFIRMATION.
 */
import type { Localized } from '@/lib/content/apartments';
import type { RoomSource } from '@/components/flight/scene/engine';

export interface FlightRoom {
  label: Localized;
  /** `<section>/<file stem>` in the apartment's own gallery. */
  photo: string;
}

export interface FlightStop {
  id: 'ii' | 'i';
  slug: string;
  floor: Localized;
  /** Short form for the floor buttons. */
  level: Localized;
  image: { base: string; width: number; height: number; alt: Localized };
  scene: Omit<RoomSource, 'src'>;
  /** The other rooms, behind the tabs under the picture. */
  rooms: FlightRoom[];
}

export const IMAGE_WIDTHS = [1000, 1600, 2400] as const;

export const flightImage = (base: string, width: (typeof IMAGE_WIDTHS)[number]) =>
  `/media/flight/${base}-${width}.webp`;

export const FLIGHT_DRAWING = {
  src: '/media/flight/haus-1016.webp',
  width: 1016,
  height: 1040,
  alt: {
    de: 'Architekturzeichnung des Hauses Schulstraße 1 in Bayreuth',
    en: 'Architectural drawing of the building at Schulstraße 1 in Bayreuth',
  },
} as const;

export const FLIGHT_SHOP = '/media/flight/laden-1680.webp';

export const flightStops: FlightStop[] = [
  {
    id: 'ii',
    slug: 'schulstrasse-ii',
    floor: { de: 'Zweites Obergeschoss', en: 'Second floor' },
    level: { de: '2. OG', en: '2nd floor' },
    image: {
      base: 'wohnen-ii',
      width: 2400,
      height: 3200,
      alt: {
        de: 'Wohnzimmer mit hellem Sofa und Couchtisch, Blick über den Essplatz zur Küche',
        en: 'Living room with a pale sofa and coffee table, looking past the dining table to the kitchen',
      },
    },
    scene: {
      ratio: 4 / 3,
      focus: [0.5, 0.52],
      plan: { vanish: [0.643, 0.375], focal: 0.924, left: 1.8, right: 0.55, floor: 1.5, ceiling: 0.95, back: 8.4 },
    },
    rooms: [
      { label: { de: 'Küche', en: 'Kitchen' }, photo: '02-kueche/IMG_4688' },
      { label: { de: 'Schlafen', en: 'Bedroom' }, photo: '03-schlafzimmer-1/IMG_4663' },
      { label: { de: 'Terrasse', en: 'Terrace' }, photo: '05-terrasse/IMG_4668' },
    ],
  },
  {
    id: 'i',
    slug: 'schulstrasse-i',
    floor: { de: 'Dachgeschoss', en: 'Top floor' },
    level: { de: 'Dachgeschoss', en: 'Top floor' },
    image: {
      base: 'wohnen-i',
      width: 2400,
      height: 1755,
      alt: {
        de: 'Wohnraum unter dem Dach mit weißem Sofa, sichtbaren Holzbalken und offener Küche',
        en: 'Living space under the roof with a white sofa, exposed timber beams and an open kitchen',
      },
    },
    scene: {
      ratio: 1755 / 2400,
      focus: [0.4, 0.6],
      plan: { vanish: [0.614, 0.443], focal: 0.8, left: 3.3, right: 0.6, floor: 1.5, ceiling: 1.2, back: 8 },
    },
    rooms: [
      { label: { de: 'Küche', en: 'Kitchen' }, photo: '02-kueche/IMG_0009' },
      { label: { de: 'Schlafen', en: 'Bedroom' }, photo: '04-schlafzimmer-2/IMG_4706' },
      { label: { de: 'Dachterrasse', en: 'Roof terrace' }, photo: '05-dachterrasse/IMG_4739' },
    ],
  },
];

export const flightWords = {
  eyebrow: { de: 'Bayreuth · Innenstadt', en: 'Bayreuth · City centre' },
  title: { de: 'Schulstraße 1', en: 'Schulstraße 1' },
  lede: {
    de: 'Zwei Apartments, ein Haus, eine Familie dahinter. Scrollen Sie, und Sie stehen im Wohnzimmer.',
    en: 'Two apartments, one house, one family behind it. Scroll, and you are standing in the living room.',
  },
  ledeStill: {
    de: 'Zwei Apartments, ein Haus, eine Familie dahinter.',
    en: 'Two apartments, one house, one family behind it.',
  },
  scroll: { de: 'Scrollen', en: 'Scroll' },
  house: { de: 'Straße', en: 'Street' },
  floors: { de: 'Etage wählen', en: 'Choose a floor' },
  living: { de: 'Wohnen', en: 'Living' },
  roomsLabel: { de: 'Räume', en: 'Rooms' },
  details: { de: 'Alle Details', en: 'All details' },
} as const satisfies Record<string, Localized>;
