'use client';

import { G } from '@/lib/gallery/copy';
import type { RegisterEntry, Section } from '@/lib/gallery/register';
import { useG } from '@/components/gallery/primitives';

/** "Einzelausstellung" / "Solo exhibition" … — what kind of listing a row is. */
export const SECTION_ONE: Record<Section, { de: string; en: string }> = {
  solo: G.archive.soloOne,
  group: G.archive.groupOne,
  curatorial: G.archive.curatorialOne,
  other: G.archive.otherOne,
};

/**
 * One listing of the exhibition record, set like a printed register: the
 * original title in italic with its translation as a gloss, then venue and
 * place, then any distinction. Shared by the artist's page and the archive so
 * the same row always reads the same way.
 */
export function EntryText({ e, showKind = true }: { e: RegisterEntry; showKind?: boolean }) {
  const { tr, locale } = useG();
  const gloss = e.title?.gloss ? tr(e.title.gloss) : null;
  // A gloss that only repeats the original (e.g. "Letters") is not shown twice.
  const showGloss = gloss && gloss.toLocaleLowerCase(locale) !== e.title!.original.toLocaleLowerCase(locale);
  const where = [e.venue ? tr(e.venue) : null, tr(e.place)].filter(Boolean).join(', ');
  return (
    <>
      {e.title && (
        <span className="g-entry-title">
          <i>{e.title.original}</i>
          {showGloss && <span className="g-entry-gloss"> ({gloss})</span>}
        </span>
      )}
      {e.event && <span className="g-entry-event">{tr(e.event)}</span>}
      <span className="g-entry-where">{where}</span>
      {(showKind || e.awards.length > 0) && (
        <span className="g-entry-meta">
          {showKind && <span className="g-label g-label--quiet">{tr(SECTION_ONE[e.section])}</span>}
          {e.awards.map((a) => (
            <span key={a.kind + a.label.de} className="g-entry-award">
              {tr(a.label)}
            </span>
          ))}
        </span>
      )}
    </>
  );
}
