'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { G } from '@/lib/gallery/copy';
import {
  CATEGORY_FILTERS,
  EMPTY_FILTERS,
  PARAM,
  filtersToSearch,
  isAwarded,
  isFiltered,
  matches,
  parseFilters,
  searchText,
  type CategoryFilter,
  type Filters,
  type RegisterEntry,
} from '@/lib/gallery/register';
import { GalleryHeader } from '@/components/gallery/header';
import { useG } from '@/components/gallery/primitives';
import { EntryText } from '@/components/gallery/register-entry';

const ARTIST_PATH = '/gallery/milan-marin';
const ARCHIVE_PATH = `${ARTIST_PATH}/archiv`;

const CATEGORY_LABEL: Record<CategoryFilter, { de: string; en: string }> = {
  all: G.archive.all,
  solo: G.archive.solo,
  group: G.archive.group,
  awards: G.archive.awards,
  curatorial: G.archive.curatorial,
  other: G.archive.other,
};

const fill = (s: string, values: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));

/**
 * The register. Every listing is in the HTML (and in print) — filters only hide
 * rows, so anchors from the artist's page always exist and printing gives the
 * whole record. Category and decade changes are history entries; typing
 * replaces the current one, so the back button steps through choices, not
 * keystrokes.
 */
export function ArchiveView({ entries, decades, initial }: { entries: RegisterEntry[]; decades: number[]; initial: Filters }) {
  const { tr, locale } = useG();
  const [f, setF] = useState<Filters>(initial);
  const [canPrint, setCanPrint] = useState(false);
  const typing = useRef<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const texts = useMemo(() => entries.map(searchText), [entries]);
  const visible = useMemo(() => entries.map((e, i) => matches(e, f, texts[i])), [entries, f, texts]);
  const shown = visible.filter(Boolean).length;
  const counts = useMemo(() => {
    const c: Record<CategoryFilter, number> = { all: entries.length, solo: 0, group: 0, awards: 0, curatorial: 0, other: 0 };
    for (const e of entries) {
      c[e.section] += 1;
      if (isAwarded(e)) c.awards += 1;
    }
    return c;
  }, [entries]);
  const years = useMemo(() => {
    const out: Array<{ year: number; idx: number[] }> = [];
    entries.forEach((e, i) => {
      const last = out[out.length - 1];
      if (last && last.year === e.year) last.idx.push(i);
      else out.push({ year: e.year, idx: [i] });
    });
    return out;
  }, [entries]);

  useEffect(() => {
    setCanPrint(true);
    const onPop = () => setF(parseFilters(new URLSearchParams(window.location.search), decades));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [decades]);

  const write = (next: Filters, mode: 'push' | 'replace') => {
    const url = `${ARCHIVE_PATH}${filtersToSearch(next)}`;
    if (url === window.location.pathname + window.location.search) return;
    if (mode === 'push') window.history.pushState(null, '', url);
    else window.history.replaceState(null, '', url);
  };
  const choose = (next: Filters) => {
    if (typing.current) window.clearTimeout(typing.current);
    setF(next);
    write(next, 'push');
  };
  const type = (query: string) => {
    const next = { ...f, query: query.slice(0, 80) };
    setF(next);
    if (typing.current) window.clearTimeout(typing.current);
    typing.current = window.setTimeout(() => write(next, 'replace'), 300);
  };
  const clear = () => {
    choose(EMPTY_FILTERS);
    searchRef.current?.focus();
  };

  const filtered = isFiltered(f);

  return (
    <>
      <a className="g-skip" href="#verzeichnis">{tr(G.nav.skip)}</a>
      <GalleryHeader sections={[]} back={{ href: ARTIST_PATH, label: G.archive.back }} center={G.archive.title} />

      <main id="main" className="g-archive g-frame">
        <header className="g-archive-head">
          <p className="g-label g-label--quiet">Milan Marin</p>
          <h1 className="g-archive-title">{tr(G.archive.title)}</h1>
          <p className="g-story-lead">{tr(G.archive.lead)}</p>
          <div className="g-archive-notes g-small">
            <p>{tr(G.archive.selectionNote)}</p>
            <p>{tr(G.archive.glossNote)}</p>
            <p>{tr(G.archive.legend)}</p>
          </div>
        </header>

        <form
          className="g-archive-form"
          method="get"
          action={ARCHIVE_PATH}
          role="search"
          aria-label={tr(G.archive.title)}
          onSubmit={(e) => {
            e.preventDefault();
            choose(f);
          }}
        >
          <fieldset className="g-archive-cats">
            <legend className="g-label g-label--quiet">{tr(G.archive.category)}</legend>
            {CATEGORY_FILTERS.map((c) => (
              <label key={c} className="g-archive-cat">
                <input type="radio" name={PARAM.category} value={c} checked={f.category === c} onChange={() => choose({ ...f, category: c })} />
                <span>
                  {tr(CATEGORY_LABEL[c])} <span className="g-num">{counts[c]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="g-archive-fields">
            <label className="g-archive-field">
              <span className="g-label g-label--quiet">{tr(G.archive.decade)}</span>
              <select name={PARAM.decade} value={f.decade ?? ''} onChange={(e) => choose({ ...f, decade: e.target.value ? Number(e.target.value) : null })}>
                <option value="">{tr(G.archive.allDecades)}</option>
                {decades.map((d) => (
                  <option key={d} value={d}>
                    {fill(tr(G.archive.decadeName), { d })}
                  </option>
                ))}
              </select>
            </label>
            <label className="g-archive-field g-archive-search">
              <span className="g-label g-label--quiet">{tr(G.archive.search)}</span>
              <input
                ref={searchRef}
                type="search"
                name={PARAM.query}
                value={f.query}
                maxLength={80}
                placeholder={tr(G.archive.searchPlaceholder)}
                autoComplete="off"
                spellCheck={false}
                lang={locale}
                onChange={(e) => type(e.target.value)}
              />
            </label>
            <button type="submit" className="g-archive-apply g-label">{tr(G.archive.apply)}</button>
          </div>
          <div className="g-archive-status">
            <p className="g-small" aria-live="polite" aria-atomic="true">
              {filtered ? fill(tr(G.archive.showing), { n: shown, total: entries.length }) : fill(tr(G.archive.total), { total: entries.length })}
            </p>
            {filtered && (
              <a
                href={ARCHIVE_PATH}
                className="g-link g-label"
                onClick={(e) => {
                  e.preventDefault();
                  clear();
                }}
              >
                {tr(G.archive.clear)}
              </a>
            )}
            {canPrint && (
              <button type="button" className="g-link g-label g-label--quiet g-archive-print" onClick={() => window.print()}>
                {tr(G.archive.print)}
              </button>
            )}
          </div>
        </form>

        <div id="verzeichnis" className="g-archive-list">
          {years.map(({ year, idx }) => (
            <section key={year} className="g-archive-year" hidden={!idx.some((i) => visible[i])} aria-labelledby={`jahr-${year}`}>
              <h2 id={`jahr-${year}`} className="g-num g-archive-y">{year}</h2>
              <ol className="g-archive-entries">
                {idx.map((i) => (
                  <li key={entries[i].key} id={entries[i].key} className="g-archive-entry" hidden={!visible[i]}>
                    <p className="g-entry-body">
                      <EntryText e={entries[i]} />
                    </p>
                  </li>
                ))}
              </ol>
            </section>
          ))}
          {shown === 0 && (
            <div className="g-archive-none">
              <p className="g-story-lead">{tr(G.archive.none)}</p>
              <a
                href={ARCHIVE_PATH}
                className="g-link g-label"
                onClick={(e) => {
                  e.preventDefault();
                  clear();
                }}
              >
                {tr(G.archive.clear)}
              </a>
            </div>
          )}
        </div>
      </main>
    </>
  );
}
