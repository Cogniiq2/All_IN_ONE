import 'server-only';
import { exhibitedArtworks, findArtist } from '@/lib/gallery/catalogue';
import { GALLERY, type Artist } from '@/lib/gallery/content';
import { publicRegister, type L, type RegisterEntry } from '@/lib/gallery/register';
import { imageVM, type ImageVM } from '@/lib/gallery/view';
import { MILAN_MARIN_REGISTER } from '@/lib/gallery/artists/milan-marin/register';
import { MILAN_MARIN_STORY, type Encounter, type Region } from '@/lib/gallery/artists/milan-marin/story';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * Everything the artist's page sends to the browser — and nothing else.
 *
 * Dates are resolved from the register on the server: the page receives the
 * public listing (its anchor key, year, place, title, venue, distinctions),
 * never a source reference, a note or the 163 rows. Paintings are resolved
 * from the live catalogue: one that is not exhibited is left out entirely.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const ARTIST_ID = 'milan-marin';
export const ARTIST_PATH = '/gallery/milan-marin';
export const ARCHIVE_PATH = `${ARTIST_PATH}/archiv`;

export interface StoryWork {
  id: string;
  href: string;
  title: string;
  year: number | null;
  technique: L | null;
  image: ImageVM;
  aspect: number;
}

export interface ArtistPageVM {
  artist: Pick<Artist, 'name' | 'portrait' | 'biography' | 'born' | 'birthDate' | 'livesAndWorks' | 'profession' | 'role' | 'recognition'>;
  title: L;
  early: { lead: RegisterEntry; then: RegisterEntry[] };
  tragovi: { rows: RegisterEntry[]; work: StoryWork | null; detail: Region };
  bodies: { rows: RegisterEntry[]; encounters: Array<Omit<Encounter, 'artworkId'> & { work: StoryWork }> };
  curatorial: RegisterEntry[];
  /** Exhibited works, for the validated way back to the one a visitor came from (`?werk=`). */
  returnable: Array<{ id: string; title: string }>;
  workCount: number;
}

function storyWork(id: string, exhibited: ReturnType<typeof exhibitedArtworks>): StoryWork | null {
  const a = exhibited.find((x) => x.id === id);
  if (!a || !a.image) return null;
  return {
    id: a.id,
    href: `/gallery/werke/${a.id}`,
    title: a.title ?? a.id,
    year: a.year,
    technique: a.technique ? { de: a.technique.de, en: a.technique.en ?? a.technique.de } : null,
    image: imageVM(a.image),
    aspect: a.image.width / a.image.height,
  };
}

/** The listing for a source reference — throws at build time if the story names a row that is not listed. */
function rowsOf(refs: readonly string[]): RegisterEntry[] {
  const { entries, keyOf } = publicRegister(MILAN_MARIN_REGISTER);
  return refs.map((ref) => {
    const key = keyOf.get(ref);
    const entry = key ? entries.find((e) => e.key === key) : undefined;
    if (!entry) throw new Error(`Galerie 26: the artist story names ${ref}, which is not a public listing`);
    return entry;
  });
}

export function milanMarinPage(): ArtistPageVM | null {
  const artist = findArtist(ARTIST_ID);
  if (!artist) return null;
  const exhibited = exhibitedArtworks().filter((a) => a.artistId === ARTIST_ID);
  const s = MILAN_MARIN_STORY;
  const encounters = s.bodies.encounters.flatMap(({ artworkId, ...rest }) => {
    const work = storyWork(artworkId, exhibited);
    return work ? [{ ...rest, work }] : [];
  });
  const [lead, ...then] = rowsOf([s.early.lead, ...s.early.then]);
  return {
    artist: {
      name: artist.name,
      portrait: artist.portrait,
      biography: artist.biography,
      born: artist.born,
      birthDate: artist.birthDate,
      livesAndWorks: artist.livesAndWorks,
      profession: artist.profession,
      role: artist.role,
      recognition: artist.recognition,
    },
    title: s.title,
    early: { lead, then },
    tragovi: { rows: rowsOf(s.tragovi.rows), work: storyWork(s.tragovi.juxtaposition.artworkId, exhibited), detail: s.tragovi.juxtaposition.detail },
    bodies: { rows: rowsOf(s.bodies.rows), encounters },
    curatorial: rowsOf(s.curatorial),
    returnable: exhibited.map((a) => ({ id: a.id, title: a.title ?? a.id })),
    workCount: exhibited.length,
  };
}

/** The gallery the page belongs to, for the closing chapter. */
export const VENUE = GALLERY.venue;
