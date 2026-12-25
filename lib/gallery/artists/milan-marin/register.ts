import 'server-only';
import type { Award, AwardKind, CareerRecord, L } from '@/lib/gallery/register';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * Milan Marin — the exhibition record, as supplied by the artist.
 *
 * Source: content/gallery/artists/milan-marin/career-register.source.txt
 * (Croatian and English transcription, one source reference per row:
 * S solo exhibitions 38 · G group exhibitions and awards, a selection, 111 ·
 * C authorial curatorial projects 14). tests/gallery-artist.test.ts checks
 * every record against it: ids, years, original titles, award wording.
 *
 * German is translated from the Croatian with the supplied English as
 * comparison; the English keeps the supplied wording wherever it is
 * unambiguous. Proper names and official titles stay as supplied, a
 * translation is shown beside a title as a gloss — never in its place.
 * Deviations from the supplied English and every open question are listed by
 * id in content/gallery/artists/milan-marin/README.md and in `private.flags`.
 *
 * Server only: the archive page passes the public projection
 * (lib/gallery/register.ts → publicRegister) to the browser — no source ids,
 * no flags.
 * ══════════════════════════════════════════════════════════════════════════
 */

const same = (s: string): L => ({ de: s, en: s });
const country = {
  HR: { de: 'Kroatien', en: 'Croatia' },
  SLO: { de: 'Slowenien', en: 'Slovenia' },
  A: { de: 'Österreich', en: 'Austria' },
  I: { de: 'Italien', en: 'Italy' },
  RO: { de: 'Rumänien', en: 'Romania' },
  F: { de: 'Frankreich', en: 'France' },
  BIH: { de: 'Bosnien und Herzegowina', en: 'Bosnia and Herzegovina' },
  CG: { de: 'Montenegro', en: 'Montenegro' },
} as const;
type Country = keyof typeof country;
/** "Piran (Slowenien)" / "Piran (Slovenia)"; a localized place name where German or English has its own. */
const at = (place: string | L, c?: Country): L => {
  const p = typeof place === 'string' ? same(place) : place;
  return c ? { de: `${p.de} (${country[c].de})`, en: `${p.en} (${country[c].en})` } : p;
};
const t = (original: string, de?: string, en?: string) => ({ original, ...(de && en ? { gloss: { de, en } } : {}) });
const a = (kind: AwardKind, de: string, en: string): Award => ({ kind, label: { de, en } });

/* Recurring venues and occasions, worded once. */
const V = {
  fonticus: { de: 'Städtische Galerie Fonticus', en: 'City Gallery Fonticus' },
  marin: { de: 'Galerie Marin', en: 'Gallery Marin' },
  piranCoastal: { de: 'Küstengalerien Piran', en: 'Piran Coastal Galleries' },
  hdlui: { de: 'Galerie HDLUI', en: 'HDLUI Gallery' },
  mmcUmag: { de: 'Galerie MMC Umag', en: 'Gallery MMC Umag' },
  avgustin: { de: 'Galerie Cene Avguštin', en: 'Cene Avguštin Gallery' },
  ldKranj: { de: 'Galerie der Kunstgesellschaft Kranj', en: 'Gallery of the Visual Art Society Kranj' },
  rovinjMuseum: { de: 'Stadtmuseum Rovinj', en: 'Rovinj Town Museum' },
  kempinski: { de: 'Kempinski Hotel Adriatic Istria', en: 'Kempinski Hotel Adriatic Istria' },
} satisfies Record<string, L>;
const E = {
  extempore: { de: 'Internationales Ex-tempore', en: 'International Extempore' },
  paintingExtempore: { de: 'Internationales Ex-tempore der Malerei', en: 'International Painting Extempore' },
  invitational: { de: 'Einladungsausstellung', en: 'Invitational exhibition' },
  thematic: { de: 'Themenprojekt', en: 'Thematic project' },
  thematicHdlui: { de: 'Themenprojekt des HDLUI', en: 'HDLUI thematic project' },
  survey: { de: 'Jahresschau der Mitglieder des HDLUI', en: 'Survey exhibition of HDLUI members' },
  contest: { de: 'Kunstwettbewerb', en: 'Visual Art Contest' },
  intlContest: { de: 'Internationaler Kunstwettbewerb', en: 'International Visual Arts Competition' },
} satisfies Record<string, L>;
/** "38. Internationales Ex-tempore der Malerei" / "XXXVIII International Painting Extempore" — the supplied English keeps its numerals. */
const nth = (n: number, roman: string, base: L): L => ({ de: `${n}. ${base.de}`, en: `${roman} ${base.en}` });
const A = {
  acquisition: a('acquisition', 'Ankaufspreis', 'Acquisitive Prize'),
  acquisitionUPT: a('acquisition', 'Ankaufspreis der Università Popolare Trieste', 'Acquisitive Prize by Università Popolare Trieste'),
  first: a('first', 'Erster Preis', 'First Prize'),
};

export const MILAN_MARIN_REGISTER: readonly CareerRecord[] = [
  /* ── Einzelausstellungen / Solo exhibitions ─────────────────────────── */
  { id: 'S001', source: 'S', year: 1996, section: 'solo', place: at('Grožnjan'), venue: V.fonticus },
  { id: 'S002', source: 'S', year: 1997, section: 'solo', place: at('Umag'), venue: V.marin },
  { id: 'S003', source: 'S', year: 1998, section: 'solo', place: at('Umag'), venue: V.marin },
  { id: 'S004', source: 'S', year: 1999, section: 'solo', place: at('Škofja Loka'), venue: { de: 'Galerie Ivan Grohar', en: 'Ivan Grohar Gallery' }, title: t('Belle Terre Istriane') },
  { id: 'S005', source: 'S', year: 1999, section: 'solo', place: at('Umag'), venue: V.marin, private: { alsoSourceRefs: ['S007'], flags: ['S005/S007: identical rows — one exhibition or two in 1999?'] } },
  { id: 'S006', source: 'S', year: 1999, section: 'solo', place: { de: 'Schweden', en: 'Sweden' }, venue: { de: 'Galerie Alvesia', en: 'Gallery Alvesia' }, private: { flags: ['S006: locality inside Sweden not supplied; HR "Alvesija", EN "Alvesia"'] } },
  { id: 'S007', source: 'S', year: 1999, section: 'solo', place: at('Umag'), venue: V.marin, private: { duplicateOf: 'S005' } },
  { id: 'S008', source: 'S', year: 2001, section: 'solo', place: at('Frankfurt'), venue: { de: 'Galerie Kunst im Alten', en: 'Gallery Kunst im Alten' } },
  { id: 'S009', source: 'S', year: 2002, section: 'solo', place: at('Piran'), venue: { de: 'Atelier Duka', en: 'Atelier Duka' }, private: { flags: ['S009: likely the solo exhibition awarded by the 2001 Piran ex-tempore (G009) — not stated, not linked publicly'] } },
  { id: 'S010', source: 'S', year: 2002, section: 'solo', place: at('Grožnjan'), venue: V.fonticus, title: t('Tragovi', 'Spuren', 'Traces') },
  { id: 'S011', source: 'S', year: 2003, section: 'solo', place: at('Umag'), venue: V.marin, title: t('Tragovi', 'Spuren', 'Traces') },
  { id: 'S012', source: 'S', year: 2004, section: 'solo', place: at('Buje'), venue: { de: 'Ethnografisches Museum', en: 'Ethnographic Museum' } },
  { id: 'S013', source: 'S', year: 2005, section: 'solo', place: at('Grožnjan'), venue: V.fonticus },
  { id: 'S014', source: 'S', year: 2010, section: 'solo', place: at('Umag'), venue: { de: 'Multimediazentrum Umag', en: 'Multimedia Centre Umag' }, title: t('Tragovi', 'Spuren', 'Traces') },
  { id: 'S015', source: 'S', year: 2011, section: 'solo', place: at('Piran'), venue: { de: 'Galerie Herman Pečarić, Küstengalerien Piran', en: 'Gallery Herman Pečarić, Coastal Galleries Piran' }, title: t('Ugovor o ljubavi', 'Ein Vertrag über die Liebe', 'A Contract on Love') },
  { id: 'S016', source: 'S', year: 2011, section: 'solo', place: at('Buje'), venue: { de: 'Städtische Galerie Orsola', en: 'City Gallery Orsola' }, title: t('Trag u srcu', 'Eine Spur im Herzen', 'A Trace in Heart') },
  { id: 'S017', source: 'S', year: 2012, section: 'solo', place: at('Pula'), venue: { de: 'Galerie Milotić', en: 'Gallery Milotić' } },
  { id: 'S018', source: 'S', year: 2013, section: 'solo', place: at('Banja Luka'), venue: same('Banski dvor') },
  { id: 'S019', source: 'S', year: 2013, section: 'solo', place: at('Novi Grad'), venue: { de: 'Rathaus', en: 'Municipal Hall' } },
  { id: 'S020', source: 'S', year: 2013, section: 'solo', place: at('Rijeka'), venue: same('Ribook') },
  { id: 'S021', source: 'S', year: 2013, section: 'solo', place: at('Rijeka'), venue: { de: 'Galerie Bruketa 2', en: 'Gallery Bruketa 2' } },
  { id: 'S022', source: 'S', year: 2014, section: 'solo', place: at('Bosanska Gradiška'), venue: { de: 'Kulturzentrum', en: 'Cultural Centre' } },
  { id: 'S023', source: 'S', year: 2014, section: 'solo', place: at('Grožnjan'), venue: V.fonticus, title: t('Tragom geste', 'Auf der Spur der Geste', 'Following the Footsteps of Gesture') },
  { id: 'S024', source: 'S', year: 2015, section: 'solo', place: at('Pula'), venue: { de: 'Galerie Luka', en: 'Gallery Luka' }, event: { de: 'Kunstprojekt', en: 'Visual art project' }, title: t('Pet dana', 'Fünf Tage', 'Five Days') },
  { id: 'S025', source: 'S', year: 2016, section: 'solo', place: { de: 'Antwerpen', en: 'Antwerp' }, venue: { de: 'Galerie Nassau 42', en: 'Gallery Nassau 42' }, title: t('Port') },
  { id: 'S026', source: 'S', year: 2017, section: 'solo', place: at('Brtonigla'), venue: { de: 'Gedenkzentrum Aleksandar Rukavina', en: 'Aleksandar Rukavina Memorial Centre' }, title: t('Good Feeling') },
  { id: 'S027', source: 'S', year: 2018, section: 'solo', place: at('Kastav'), venue: { de: 'Galerie Sveta Trojica', en: 'Gallery Sveta Trojica' }, title: t('Don’t be Afraid') },
  { id: 'S028', source: 'S', year: 2019, section: 'solo', place: at('Umag'), venue: { de: 'Stadtmuseum Umag', en: 'Umag Town Museum' } },
  { id: 'S029', source: 'S', year: 2019, section: 'solo', place: at('Umag'), venue: V.kempinski, title: t('Tragom geste', 'Auf der Spur der Geste', 'Following the Footsteps of Gesture') },
  { id: 'S030', source: 'S', year: 2020, section: 'solo', place: at('Savudrija'), venue: { de: 'Hotel Kempinski Adriatic', en: 'Kempinski Hotel Adriatic' } },
  { id: 'S031', source: 'S', year: 2021, section: 'solo', place: at('Savudrija'), venue: { de: 'Hotel Kempinski Adriatic', en: 'Kempinski Hotel Adriatic' }, event: { de: 'Dauerpräsentation', en: 'Permanent display' }, private: { flags: ['S031: EN "permanent setup" shown as "Permanent display"'] } },
  { id: 'S032', source: 'S', year: 2022, section: 'solo', place: at('Umag'), venue: V.kempinski, title: t('Letters') },
  { id: 'S033', source: 'S', year: 2022, section: 'solo', place: at('Pula'), venue: { de: 'Städtische Galerie Antun Motika', en: 'City Gallery Antun Motika' }, title: t('Imaginarni krajolici & Ptice', 'Imaginäre Landschaften & Vögel', 'Imaginary Landscapes & Birds') },
  { id: 'S034', source: 'S', year: 2023, section: 'solo', place: at('Zaprešić'), venue: { de: 'Galerie Razvid, Volkshochschule Zaprešić', en: 'Gallery Razvid, People’s Open University Zaprešić' }, title: t('Imaginarni krajolici & Ptice', 'Imaginäre Landschaften & Vögel', 'Imaginary Landscapes & Birds') },
  { id: 'S035', source: 'S', year: 2023, section: 'solo', place: at('Zagreb'), venue: { de: 'Galerie Idealni grad, Zentrum für Kultur und Bildung Susedgrad', en: 'Gallery Idealni grad, Center for Culture and Education Susedgrad' }, title: t('Imaginarni krajolici & Ptice', 'Imaginäre Landschaften & Vögel', 'Imaginary Landscapes & Birds') },
  { id: 'S036', source: 'S', year: 2023, section: 'solo', place: at('Grožnjan'), venue: V.fonticus, title: t('Letters') },
  { id: 'S037', source: 'S', year: 2023, section: 'solo', place: at('Labin'), venue: { de: 'Galerie Alvona', en: 'Gallery Alvona' }, title: t('Don’t be Afraid') },
  {
    id: 'S038', source: 'S', year: 2026, section: 'other', place: at('Opatija'),
    venue: { de: 'Kunstpavillon Juraj Šporer', en: 'Juraj Šporer Art Pavilion' }, title: t('Enterijeri', 'Interieurs', 'Interiors'),
    private: { flags: ['S038: listed as solo, the announcement names two artists — shown under "Other exhibitions"', 'S038: EN source "Enteriors"; gloss shows "Interiors"'] },
  },

  /* ── Gruppenausstellungen und Preise (Auswahl) / Group exhibitions and awards (selection) ── */
  { id: 'G001', source: 'G', year: 1996, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus },
  { id: 'G002', source: 'G', year: 1998, section: 'group', place: at('Grožnjan', 'HR'), event: E.extempore, awards: [A.acquisitionUPT] },
  { id: 'G003', source: 'G', year: 1998, section: 'group', place: at('Zagreb', 'HR'), venue: { de: 'Galerie CROSCO', en: 'Gallery CROSCO' }, event: { de: 'Ausstellung dreier eingeladener Künstler', en: 'Exhibition of three invited authors' } },
  { id: 'G004', source: 'G', year: 1999, section: 'group', place: at('Piran', 'SLO'), venue: { de: 'Städtische Galerie (Križni hodnik), Küstengalerien Piran', en: 'City Gallery (Križni h.), Piran Coastal Galleries' }, event: nth(34, 'XXXIV', E.paintingExtempore), awards: [A.acquisition], private: { flags: ['G004: "Križni h." expanded to "Križni hodnik" in German only'] } },
  { id: 'G005', source: 'G', year: 1999, section: 'group', place: at('Rovinj', 'HR'), event: same('Grisia'), awards: [A.acquisition] },
  { id: 'G006', source: 'G', year: 1999, section: 'group', place: at('Grožnjan', 'HR'), event: E.extempore, awards: [A.acquisition] },
  { id: 'G007', source: 'G', year: 1999, section: 'group', place: at('Krašić', 'HR'), venue: { de: 'Städtische Galerie', en: 'City Gallery' } },
  { id: 'G008', source: 'G', year: 2000, section: 'group', place: at('Piran', 'SLO'), venue: { de: 'Städtische Galerie (Galerie Gaspar), Küstengalerien Piran', en: 'City Gallery (Gallery Gaspar), Piran Coastal Galleries' }, event: nth(35, 'XXXV', E.paintingExtempore), awards: [A.acquisition] },
  {
    id: 'G009', source: 'G', year: 2001, section: 'group', place: at('Piran', 'SLO'),
    venue: { de: 'Städtische Galerie (Galerie Gaspar), Küstengalerien Piran', en: 'City Gallery (Gallery Gaspar), Piran Coastal Galleries' },
    event: nth(36, 'XXXVI', E.paintingExtempore),
    awards: [a('prize', 'Preis: eine Einzelausstellung im Atelier Duka, Piran', 'Prize: a solo exhibition at Atelier Duka, Piran')],
    private: { flags: ['G009: Croatian only — English translated by Galerie 26 for the archive'] },
  },
  { id: 'G010', source: 'G', year: 2001, section: 'group', place: at('Grožnjan', 'HR'), event: E.extempore, awards: [A.acquisition], private: { flags: ['G010: EN omits the country'] } },
  { id: 'G011', source: 'G', year: 2002, section: 'group', place: at('Piran', 'SLO'), venue: V.piranCoastal, event: nth(37, 'XXXVII', E.extempore), awards: [a('prize', 'Großer Hotelpreis', 'Grand Hotel Prize')], private: { flags: ['G011: "Velika hotelska nagrada" — a hotel’s grand prize or the prize of a Grand Hotel? Classified as a named prize, not as the main award'] } },
  { id: 'G012', source: 'G', year: 2002, section: 'group', place: at('Vodnjan', 'HR'), venue: { de: 'Städtische Galerie', en: 'City Gallery' }, event: same('Ex-tempore Vodnjan'), awards: [A.acquisition] },
  { id: 'G013', source: 'G', year: 2003, section: 'group', place: at('Piran', 'SLO'), venue: V.piranCoastal, event: nth(38, 'XXXVIII', E.paintingExtempore), awards: [A.first] },
  { id: 'G014', source: 'G', year: 2003, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, awards: [a('prize', 'Preis der Stadt Grožnjan', 'Prize of the City of Grožnjan')] },
  { id: 'G015', source: 'G', year: 2003, section: 'group', place: at('Buje', 'HR'), event: E.intlContest, awards: [A.first] },
  { id: 'G016', source: 'G', year: 2004, section: 'group', place: at('Piran', 'SLO'), venue: { de: 'Städtische Galerie, Küstengalerien Piran', en: 'City Gallery, Piran Coastal Galleries' }, event: nth(39, 'XXXIX', E.extempore), awards: [a('acquisition', 'Großer Ankaufspreis Soline', 'Grand Acquisitive Prize Soline')] },
  { id: 'G017', source: 'G', year: 2004, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, awards: [A.acquisitionUPT] },
  { id: 'G018', source: 'G', year: 2004, section: 'group', place: at('Vodnjan', 'HR'), event: E.extempore, awards: [a('third', 'Dritter Preis', 'Third Prize')] },
  { id: 'G019', source: 'G', year: 2005, section: 'group', place: at('Grožnjan', 'HR'), event: nth(12, 'XII', E.extempore), awards: [a('second', 'Zweiter Preis', 'Second Prize')] },
  { id: 'G020', source: 'G', year: 2005, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: E.thematic, title: t('Evokacija oblika', 'Evokation der Formen', 'Evocation of Forms') },
  { id: 'G021', source: 'G', year: 2005, section: 'group', place: at('Halbenrain', 'A'), venue: { de: 'Gemeindeamt Halbenrain', en: 'Halbenrain Municipality Building' }, title: t('Znakovi i stanja', 'Zeichen und Zustände', 'Signs and States') },
  { id: 'G022', source: 'G', year: 2005, section: 'group', place: at({ de: 'Wien', en: 'Vienna' }, 'A'), venue: { de: 'Burgenländisch-kroatisches Zentrum, Bečkol', en: 'Burgenland Croats Centre, Bečkol' }, event: E.thematic, title: t('Znakovi i stanja', 'Zeichen und Zustände', 'Signs and States') },
  { id: 'G023', source: 'G', year: 2005, section: 'group', place: at('Sibiu', 'RO'), venue: { de: 'Moderne Galerie / Brukenthal-Museum', en: 'Modern Gallery / Brukenthal Museum' }, event: E.thematic, title: t('Komunikacija', 'Kommunikation', 'Communication') },
  { id: 'G024', source: 'G', year: 2005, section: 'group', place: at({ de: 'Bacilly, Normandie', en: 'Bacilly, Normandy' }, 'F'), venue: same('European House of Art'), event: { de: 'Künstlerkolonie', en: 'Visual Arts Colony' }, private: { flags: ['G024: "Le Mont Saint Michelle" (sic) omitted from the public line — spelling unclear, the locality is Bacilly'] } },
  { id: 'G025', source: 'G', year: 2005, section: 'group', place: at('Vipavski Križ', 'SLO'), venue: { de: 'Städtische Galerie', en: 'City Gallery' }, event: { de: 'Ausstellung auf Einladung', en: 'Exhibition by invitation' } },
  { id: 'G026', source: 'G', year: 2006, section: 'group', place: at('Piran', 'SLO'), venue: V.piranCoastal, event: nth(41, 'XLI', E.paintingExtempore), awards: [a('prize', 'Sonderpreis ART Ljubljana', 'Special Prize ART Ljubljana')] },
  { id: 'G027', source: 'G', year: 2006, section: 'group', place: at('Vodnjan', 'HR'), venue: { de: 'Italienische Gemeinschaft', en: 'Italian Union' }, event: same('Ex-tempore Vodnjan'), awards: [a('prize', 'Preis der Galerie Milotić', 'Gallery Milotić Prize')], private: { flags: ['G027: HR "Zajednica Talijana" (Italian Community), EN "Italian Union"'] } },
  { id: 'G028', source: 'G', year: 2006, section: 'group', place: at('Grožnjan', 'HR'), event: E.extempore, awards: [A.acquisition] },
  { id: 'G029', source: 'G', year: 2006, section: 'group', place: at('Krasica', 'HR'), event: E.contest, awards: [A.acquisition] },
  { id: 'G030', source: 'G', year: 2007, section: 'group', place: at('Portorož', 'SLO'), venue: { de: 'Galerie Monfort, Küstengalerien Piran', en: 'Monfort Exhibition Space, Piran Coastal Galleries' }, event: nth(42, 'XLII', { de: 'Internationales Ex-tempore Piran', en: 'International Extempore Piran' }), awards: [a('shortlist', 'Engere Auswahl für den Grand Prix', 'Shortlisted for the Grand Prix')], private: { flags: ['G030: HR "shortlist of five", EN "along with five other artists" — size of the shortlist omitted publicly'] } },
  { id: 'G031', source: 'G', year: 2007, section: 'group', place: at('Grožnjan', 'HR'), event: E.extempore, awards: [A.acquisition] },
  { id: 'G032', source: 'G', year: 2007, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: E.thematic, title: t('Voda', 'Wasser', 'Water') },
  { id: 'G033', source: 'G', year: 2007, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: E.thematic, title: t('Ljudsko tijelo tjelesno', 'Der menschliche Körper, körperlich', 'Human Bodily Body') },
  { id: 'G034', source: 'G', year: 2007, section: 'group', place: at('Krasica', 'HR'), event: E.contest, awards: [A.acquisition] },
  { id: 'G035', source: 'G', year: 2008, section: 'group', place: at('Piran', 'SLO'), venue: V.piranCoastal, event: nth(43, 'XLIII', { de: 'Internationales Ex-tempore Piran', en: 'International Extempore Piran' }), awards: [A.acquisition, a('shortlist', 'Engere Auswahl für den Grand Prix', 'Shortlisted for the Grand Prix')], private: { flags: ['G035: HR "shortlist of seven", EN "along with seven other authors" — size omitted publicly'] } },
  { id: 'G036', source: 'G', year: 2008, section: 'group', place: at('Grožnjan', 'HR'), event: E.extempore, awards: [A.acquisitionUPT] },
  { id: 'G037', source: 'G', year: 2008, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: E.thematic, title: t('Zrak', 'Luft', 'Air') },
  { id: 'G038', source: 'G', year: 2009, section: 'group', place: at('Zagreb', 'HR'), venue: { de: 'Galerie Zvonimir', en: 'Gallery Zvonimir' }, event: E.thematic, title: t('Zrak', 'Luft', 'Air') },
  { id: 'G039', source: 'G', year: 2009, section: 'group', place: at('Piran', 'SLO'), venue: V.piranCoastal, event: nth(44, 'XLIV', { de: 'Internationales Ex-tempore der Malerei Piran', en: 'International Painting Extempore Piran' }), awards: [a('prize', 'Großer Preis ART Ljubljana', 'Grand Prize ART Ljubljana'), a('mention', 'Ehrende Anerkennung der Jury', 'Jury Honourable Recognition')] },
  { id: 'G040', source: 'G', year: 2009, section: 'group', place: at('Grožnjan', 'HR'), event: E.extempore, awards: [a('mention', 'Anerkennung der Jury', 'Jury Recognition')] },
  { id: 'G041', source: 'G', year: 2010, section: 'group', place: at('Portorož', 'SLO'), venue: { de: 'Galerie Monfort, Küstengalerien Piran', en: 'Gallery Monfort, Piran Coastal Galleries' }, event: nth(45, 'XLV', { de: 'Internationales Ex-tempore der Malerei Piran', en: 'International Painting Extempore Piran' }), awards: [A.acquisition] },
  { id: 'G042', source: 'G', year: 2010, section: 'group', place: at('Sečovlje', 'SLO'), event: { de: 'Ex-tempore der Malerei', en: 'Painting Extempore' }, awards: [A.acquisition] },
  { id: 'G043', source: 'G', year: 2010, section: 'group', place: at('Grožnjan', 'HR'), event: E.paintingExtempore, awards: [a('acquisition', 'Sonder-Ankaufspreis', 'Special Acquisitive Prize')] },
  { id: 'G044', source: 'G', year: 2010, section: 'group', place: at('Krasica', 'HR'), event: E.intlContest, awards: [A.first] },
  { id: 'G045', source: 'G', year: 2011, section: 'group', place: at('Buje', 'HR'), venue: { de: 'Städtische Galerie Orsola', en: 'City Gallery Orsola' }, event: E.invitational },
  { id: 'G046', source: 'G', year: 2011, section: 'group', place: at('Novigrad', 'HR'), event: { de: 'Ex-tempore der Malerei', en: 'Painting Extempore' }, awards: [a('second', 'Zweiter Preis der Fachjury', 'Second Jury Prize')] },
  { id: 'G047', source: 'G', year: 2011, section: 'group', place: at('Vodnjan', 'HR'), event: { de: 'Ex-tempore der Malerei', en: 'Painting Extempore' }, awards: [A.acquisitionUPT] },
  { id: 'G048', source: 'G', year: 2011, section: 'group', place: at('Rovinj', 'HR'), event: { de: 'Künstlerkolonie 2011, Einladungsausstellung', en: 'Visual Arts Colony 2011, invitational exhibition' } },
  { id: 'G049', source: 'G', year: 2011, section: 'group', place: at('Rovinj', 'HR'), event: nth(44, 'XLIV', same('Grisia')), awards: [a('acquisition', 'Ankaufspreis „Esel“ Kurili', 'Acquisitive Prize “Esel” Kurili')], private: { flags: ['G049: meaning of „Esel“ Kurili unclear (sponsor? work title?) — shown as supplied'] } },
  { id: 'G050', source: 'G', year: 2011, section: 'group', place: at('Grožnjan', 'HR'), event: E.paintingExtempore, awards: [a('mention', 'Belobigung der Fachjury', 'Jury Commendation')] },
  { id: 'G051', source: 'G', year: 2012, section: 'group', place: at('Kastav', 'HR'), awards: [a('first', 'Erster Preis für Malerei', 'First Painting Prize')], private: { flags: ['G051: the occasion of the Kastav prize is not supplied'] } },
  { id: 'G052', source: 'G', year: 2012, section: 'group', place: at('Vodnjan', 'HR'), event: E.extempore, awards: [A.first] },
  { id: 'G053', source: 'G', year: 2012, section: 'group', place: at('Rovinj', 'HR'), event: same('Grisia'), awards: [A.acquisition] },
  { id: 'G054', source: 'G', year: 2012, section: 'group', place: at('Piran', 'SLO'), event: E.extempore, awards: [a('prize', 'Sonderpreis des Geschäfts ART Ljubljana', 'Special Prize by ART Store Ljubljana')] },
  { id: 'G055', source: 'G', year: 2012, section: 'group', place: at('Grožnjan', 'HR'), event: E.extempore, awards: [a('acquisition', 'Ankaufspreis Fingra di Fiume e Kapitel di Gimino', 'Acquisitive Prize Fingra di Fiume e Kapitel di Gimino')], private: { flags: ['G055: HR "Ex-tempore", EN "International Extempore"'] } },
  { id: 'G056', source: 'G', year: 2012, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: { de: 'Künstlerkolonie, ausgewähltes Kunstprojekt', en: 'Art colony, selected visual art project' }, title: t('Dimenzije', 'Dimensionen', 'Dimensions'), private: { flags: ['G056: HR abbreviations "kol, sel." read as in the supplied English'] } },
  { id: 'G057', source: 'G', year: 2013, section: 'group', place: at('Krasica', 'HR'), event: E.intlContest, awards: [a('second', 'Zweiter Preis der Fachjury', 'Second Jury Prize')] },
  { id: 'G058', source: 'G', year: 2013, section: 'group', place: at('Buje', 'HR'), event: { de: 'IstraArt, Internationales Ex-tempore', en: 'IstraArt, International Extempore' }, awards: [a('first', 'Erster Preis der Fachjury', 'First Jury Prize')], private: { flags: ['G058: EN gives "Buje (Istria)", HR "Buje (HR)" — shown with Croatia'] } },
  { id: 'G059', source: 'G', year: 2013, section: 'group', place: at('Rijeka', 'HR'), venue: { de: 'Busbahnhof Rijeka', en: 'Bus Station Rijeka' }, event: { de: 'Kunstprojekt', en: 'Visual Art Project' }, title: t('Umjetnost na čekanju', 'Kunst in der Warteschleife', 'Art on Hold') },
  { id: 'G060', source: 'G', year: 2013, section: 'group', place: at('Rijeka, Zagreb, Split', 'HR'), event: { de: 'Mosaik-Biennale', en: 'Biennial of Mosaics' } },
  { id: 'G061', source: 'G', year: 2013, section: 'group', place: at('Rovinj'), venue: V.rovinjMuseum, event: E.invitational },
  { id: 'G062', source: 'G', year: 2013, section: 'group', place: at('Pula', 'HR'), venue: same('MMC Luka'), event: E.survey, private: { flags: ['G062: EN "the the" corrected'] } },
  { id: 'G063', source: 'G', year: 2013, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: E.thematic, title: t('Arpeggio ostinato') },
  { id: 'G064', source: 'G', year: 2014, section: 'group', place: at('Buje', 'HR'), event: same('IstraArt'), awards: [a('mention', 'Anerkennung der Fachjury', 'Jury Recognition')] },
  { id: 'G065', source: 'G', year: 2014, section: 'group', place: at('Coseano', 'I'), event: same('Premio arte Coseano'), awards: [A.acquisition, a('nomination', 'Nominierung für den Hauptpreis', 'Nomination for the Main Prize')] },
  { id: 'G066', source: 'G', year: 2014, section: 'group', place: at('Piran', 'SLO'), event: E.extempore, awards: [a('prize', 'Großer Preis der Gemeinde Koper', 'Grand Prize of the Municipality of Koper')], private: { flags: ['G066: HR/EN "Kopar" — shown as Koper'] } },
  { id: 'G067', source: 'G', year: 2015, section: 'group', place: at('Sarajevo', 'BIH'), venue: same('Collegium Artisticum'), event: E.thematic, title: t('Linija krize-kriza crte', 'Linie der Krise – Krise der Linie', 'Line of Crisis – Crisis of Line') },
  { id: 'G068', source: 'G', year: 2015, section: 'group', place: at('Piran', 'SLO'), venue: { de: 'Städtische Galerie, Küstengalerien', en: 'City Gallery, Coastal Galleries' }, event: { de: 'Ausstellung der Erstpreisträger', en: 'Exhibition of laureates' } },
  { id: 'G069', source: 'G', year: 2015, section: 'group', place: at('Rovinj', 'HR'), venue: V.rovinjMuseum, event: E.invitational },
  { id: 'G070', source: 'G', year: 2015, section: 'group', place: at('Piran', 'SLO'), event: E.extempore, awards: [A.acquisition] },
  { id: 'G071', source: 'G', year: 2016, section: 'group', place: at('Split', 'HR'), event: { de: 'Ausstellung zweier eingeladener Künstler', en: 'Exhibition of two invited authors' } },
  { id: 'G072', source: 'G', year: 2016, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: E.thematic },
  { id: 'G073', source: 'G', year: 2016, section: 'group', place: at('Piran', 'SLO'), event: E.extempore, awards: [A.acquisition] },
  { id: 'G074', source: 'G', year: 2016, section: 'group', place: at('Rovinj', 'HR'), venue: V.rovinjMuseum, event: E.invitational },
  { id: 'G075', source: 'G', year: 2017, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: E.thematic },
  { id: 'G076', source: 'G', year: 2017, section: 'group', place: at('Piran', 'SLO'), event: E.extempore, awards: [A.acquisition] },
  { id: 'G077', source: 'G', year: 2017, section: 'group', place: at('Brtonigla', 'HR'), venue: { de: 'Gedenkzentrum Aleksandar Rukavina', en: 'Aleksandar Rukavina Memorial Centre' } },
  { id: 'G078', source: 'G', year: 2018, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: E.thematic },
  { id: 'G079', source: 'G', year: 2018, section: 'group', place: at('Pula', 'HR'), venue: { de: 'Galerie MMC Luka', en: 'Gallery MMC Luka' }, event: { de: 'Jahresschau', en: 'Survey exhibition' } },
  { id: 'G080', source: 'G', year: 2019, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: { de: 'Jahresschau', en: 'Survey exhibition' } },
  { id: 'G081', source: 'G', year: 2019, section: 'group', place: at('Brežice', 'SLO'), venue: { de: 'Museum Brežice', en: 'Museum Brežice' }, event: E.invitational },
  { id: 'G082', source: 'G', year: 2019, section: 'group', place: at('Grožnjan', 'HR'), event: E.thematic, title: t('Komunikacija', 'Kommunikation', 'Communication') },
  { id: 'G083', source: 'G', year: 2019, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.thematic, title: t('Ima li umjetnosti nakon interneta', 'Gibt es Kunst nach dem Internet', 'Is There Art After Internet') },
  { id: 'G084', source: 'G', year: 2019, section: 'group', place: at('Rijeka', 'HR'), venue: { de: 'Galerie Klović, HDLUR', en: 'Gallery Klović, Croatian Association of Visual Artists of Rijeka' }, event: E.invitational },
  { id: 'G085', source: 'G', year: 2020, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.thematic, title: t('Ljeto', 'Sommer', 'Summer') },
  { id: 'G086', source: 'G', year: 2020, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.thematic, title: t('Crni labud', 'Schwarzer Schwan', 'Black Swan') },
  { id: 'G087', source: 'G', year: 2020, section: 'group', place: at('Kotor', 'CG'), venue: { de: 'Glasgalerie (Staklena galerija)', en: 'Glass Gallery' }, event: E.thematicHdlui, title: t('Don’t be afraid') },
  { id: 'G088', source: 'G', year: 2020, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: { de: '1. Biennale der Zeichnung', en: 'I Biennial of Drawings' } },
  { id: 'G089', source: 'G', year: 2020, section: 'group', place: at('Kranj', 'SLO'), venue: V.avgustin, event: E.thematicHdlui, title: t('Paralelni svijet', 'Parallelwelt', 'Parallel World'), private: { flags: ['G089: split from one Word paragraph with G090', 'G089/C003: "Paralelni svijet" dated 2020 here, 2021 in the curatorial list'] } },
  { id: 'G090', source: 'G', year: 2022, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.thematicHdlui, title: t('Ja i moja osobnost', 'Ich und meine Persönlichkeit', 'Me and My Personality'), private: { flags: ['G090: split from one Word paragraph with G089', 'G090/C004: "Ja i moja osobnost" dated 2022 here, 2021 in the curatorial list'] } },
  { id: 'G091', source: 'G', year: 2022, section: 'group', place: at('Kranj', 'SLO'), venue: V.avgustin, event: E.thematicHdlui, title: t('Autoportret', 'Selbstporträt', 'Self-portrait') },
  { id: 'G092', source: 'G', year: 2022, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.thematicHdlui, title: t('Plavo', 'Blau', 'Blue') },
  { id: 'G093', source: 'G', year: 2023, section: 'group', place: at('Kranj', 'SLO'), venue: V.ldKranj, title: t('Istarski umjetnici u Kranju', 'Istrische Künstler in Kranj', 'Istrian Artists in Kranj'), private: { flags: ['G093/C007: venue differs — Kunstgesellschaft Kranj here, Galerie Cene Avguštin in the curatorial list'] } },
  { id: 'G094', source: 'G', year: 2023, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.survey },
  { id: 'G095', source: 'G', year: 2023, section: 'group', place: at('Pula', 'HR'), venue: { de: 'Galerie HDLUI, Zagrebačka 4', en: 'HDLUI Gallery, Zagrebačka 4' }, event: { de: '2. Biennale der Zeichnung', en: 'II Biennial of Drawings' } },
  { id: 'G096', source: 'G', year: 2023, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: E.thematic, title: t('Memorija', 'Erinnerung', 'Memory') },
  { id: 'G097', source: 'G', year: 2024, section: 'group', place: at('Pula', 'HR'), venue: { de: 'Städtische Galerie Pula', en: 'City Gallery Pula' }, title: t('Pritajeno grožnjansko blago', 'Verborgener Schatz aus Grožnjan', 'Concealed Treasure of Grožnjan') },
  { id: 'G098', source: 'G', year: 2024, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: E.thematic, title: t('Distopija', 'Dystopie', 'Dystopia') },
  { id: 'G099', source: 'G', year: 2024, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.thematic, title: t('Voda', 'Wasser', 'Water') },
  { id: 'G100', source: 'G', year: 2024, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.thematic, title: t('Minimalizam', 'Minimalismus', 'Minimalism') },
  { id: 'G101', source: 'G', year: 2024, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.survey },
  { id: 'G102', source: 'G', year: 2024, section: 'group', place: at('Umag', 'HR'), venue: V.mmcUmag, event: E.thematicHdlui, title: t('Good feeling') },
  { id: 'G103', source: 'G', year: 2025, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: { de: '3. Biennale der Zeichnung', en: 'III Biennial of Drawings' } },
  { id: 'G104', source: 'G', year: 2025, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, title: t('Grožnjan 60') },
  { id: 'G105', source: 'G', year: 2025, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.thematic, title: t('Kad otpad postaje Umjetnost', 'Wenn Abfall zu Kunst wird', 'When Waste Becomes Art') },
  { id: 'G106', source: 'G', year: 2025, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.survey },
  { id: 'G107', source: 'G', year: 2025, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.thematic, title: t('Percepcija snova', 'Wahrnehmung der Träume', 'Perception of Dreams') },
  { id: 'G108', source: 'G', year: 2025, section: 'group', place: at('Grožnjan', 'HR'), venue: V.fonticus, event: E.thematic, title: t('Detalj kao odrednica', 'Das Detail als Leitlinie', 'Detail as Guideline') },
  { id: 'G109', source: 'G', year: 2025, section: 'group', place: at('Kranj', 'SLO'), venue: V.ldKranj, event: E.thematicHdlui, title: t('Good Feeling') },
  { id: 'G110', source: 'G', year: 2026, section: 'group', place: at('Pula', 'HR'), venue: V.hdlui, event: E.thematicHdlui, title: t('Pejzaž u tranziciji', 'Landschaft im Übergang', 'Landscape in Transition') },
  { id: 'G111', source: 'G', year: 2026, section: 'group', place: at('Umag', 'HR'), venue: { de: 'Galerie MMC', en: 'Gallery MMC' }, event: E.thematicHdlui, title: t('Look away') },

  /* ── Kuratorische Projekte / Authorial curatorial projects ─────────── */
  { id: 'C001', source: 'C', year: 2019, section: 'curatorial', place: at('Pula', 'HR'), venue: V.hdlui, title: t('Trava je još uvijek zelena', 'Das Gras ist immer noch grün', 'Grass is Still Green') },
  { id: 'C002', source: 'C', year: 2020, section: 'curatorial', place: at('Kotor', 'CG'), venue: { de: 'Glasgalerie (Staklena galerija), Stadt Kotor', en: 'Glass Gallery, City of Kotor' }, title: t('Don’t be afraid') },
  { id: 'C003', source: 'C', year: 2021, section: 'curatorial', place: at('Kranj', 'SLO'), venue: V.avgustin, title: t('Paralelni svijet', 'Parallelwelt', 'Parallel World'), private: { flags: ['C003/G089: year differs (2021 / 2020)'] } },
  { id: 'C004', source: 'C', year: 2021, section: 'curatorial', place: at('Pula', 'HR'), venue: V.hdlui, title: t('Ja i moja osobnost', 'Ich und meine Persönlichkeit', 'Me and My Personality'), private: { flags: ['C004/G090: year differs (2021 / 2022)'] } },
  { id: 'C005', source: 'C', year: 2022, section: 'curatorial', place: at('Kranj', 'SLO'), venue: V.avgustin, title: t('Autoportret', 'Selbstporträt', 'Self-portrait') },
  { id: 'C006', source: 'C', year: 2022, section: 'curatorial', place: at('Umag', 'HR'), venue: V.mmcUmag, title: t('Umjetnost i erotika-erotika u umjetnosti', 'Kunst und Erotik – Erotik in der Kunst', 'Art and Erotica – Erotica in Art') },
  { id: 'C007', source: 'C', year: 2023, section: 'curatorial', place: at('Kranj', 'SLO'), venue: V.avgustin, title: t('Istarski umjetnici u Kranju', 'Istrische Künstler in Kranj', 'Istrian Artists in Kranj'), private: { flags: ['C007/G093: venue differs'] } },
  { id: 'C008', source: 'C', year: 2023, section: 'curatorial', place: at('Pula', 'HR'), venue: V.hdlui, title: t('Pranje mozga', 'Gehirnwäsche', 'Brainwashing') },
  { id: 'C009', source: 'C', year: 2023, section: 'curatorial', place: at({ de: 'Pula und Umag', en: 'Pula and Umag' }, 'HR'), venue: { de: 'Galerie HDLUI, Pula, und Galerie MMC Umag', en: 'HDLUI Gallery, Pula, and Gallery MMC Umag' }, title: t('Rekvijem za ljepotu', 'Requiem für die Schönheit', 'Requiem for Beauty') },
  { id: 'C010', source: 'C', year: 2023, section: 'curatorial', place: at('Pula', 'HR'), venue: V.hdlui, title: t('Umjetnost i politika', 'Kunst und Politik', 'Art and Politics'), private: { flags: ['C010: HR omits the country'] } },
  { id: 'C011', source: 'C', year: 2023, section: 'curatorial', place: at('Pula', 'HR'), venue: V.hdlui, title: t('Autoriteti', 'Autoritäten', 'Authorities'), private: { flags: ['C011: HR omits the country'] } },
  { id: 'C012', source: 'C', year: 2024, section: 'curatorial', place: at({ de: 'Pula und Umag', en: 'Pula and Umag' }, 'HR'), venue: { de: 'Galerie HDLUI, Pula, und Galerie MMC Umag', en: 'HDLUI Gallery, Pula, and Gallery MMC Umag' }, title: t('Tragom geste', 'Auf der Spur der Geste', 'Following the Footsteps of Gesture') },
  { id: 'C013', source: 'C', year: 2025, section: 'curatorial', place: { de: 'Umag (Kroatien) und Kranj (Slowenien)', en: 'Umag (Croatia) and Kranj (Slovenia)' }, venue: { de: 'Galerie MMC Umag und Galerie der Kunstgesellschaft Kranj', en: 'Gallery MMC Umag and Gallery of the Visual Art Society Kranj' }, title: t('Good Feeling') },
  { id: 'C014', source: 'C', year: 2026, section: 'curatorial', place: { de: 'Umag (Kroatien) und Kranj (Slowenien)', en: 'Umag (Croatia) and Kranj (Slovenia)' }, venue: { de: 'Galerie MMC Umag und Galerie der Kunstgesellschaft Kranj', en: 'Gallery MMC Umag and Gallery of the Visual Art Society Kranj' }, title: t('Izvrnuti pogled-Look away', 'Umgekehrter Blick', 'Inverted Gaze') },
];
