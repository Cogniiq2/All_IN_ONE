import type { Metadata } from 'next';
import Link from 'next/link';
import { requireOperator } from '@/lib/admin/auth';
import { EMAIL_PREVIEWS, findEmailPreview } from '@/lib/email/previews';
import { SITE_URL } from '@/lib/content/brand';
import { PageHeader, Section } from '@/components/admin/primitives';
import { SystemTabs, ToneBadge } from '@/components/admin/ops/ops';

export const metadata: Metadata = { title: 'Email gallery' };
export const dynamic = 'force-dynamic';

const DIVISION: Record<string, string> = { atelier: 'Atelier', residences: 'Residences', galerie: 'Galerie 26', control: 'Control' };
const WIDTH = { desktop: 680, mobile: 375 } as const;

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

function href(id: string, locale: string, width: string): string {
  return `/admin/system/emails?${new URLSearchParams({ id, locale, width }).toString()}`;
}

/**
 * Every e-mail the platform sends, rendered from the same templates with the
 * registry's demo data (lib/email/previews.ts — "Beispiel" names at
 * example.invalid, a preview banner in every mail). Nothing is sent.
 *
 * The HTML is shown in a sandboxed iframe (`sandbox=""`: no script, no form,
 * no navigation, an opaque origin). Absolute links to the public site are
 * made relative for display only, so the wordmark loads under Control's
 * content-security policy; the mail itself is unchanged.
 */
export default async function EmailGalleryPage({ searchParams = {} }: { searchParams?: Params }) {
  await requireOperator('view', '/admin/system/emails');
  const selected = findEmailPreview(one(searchParams.id)) ?? EMAIL_PREVIEWS[0];
  const askedLocale = one(searchParams.locale) === 'en' ? 'en' : 'de';
  const locale = selected.locales.includes(askedLocale) ? askedLocale : selected.locales[0];
  const width = one(searchParams.width) === 'mobile' ? 'mobile' : 'desktop';
  const rendered = selected.render(locale);
  const html = rendered.html.split(`${SITE_URL}/`).join('/');
  const groups = Array.from(new Set(EMAIL_PREVIEWS.map((p) => p.division)));

  return (
    <>
      <SystemTabs />
      <PageHeader eyebrow="System" title="Email gallery" description={`${EMAIL_PREVIEWS.length} e-mails, rendered from the live templates with demonstration data. Nothing on this page sends anything.`} />

      <div className="grid gap-x-10 lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
        <Section title="E-mails" id="list">
          <div className="grid gap-4 pt-3">
            {groups.map((g) => (
              <div key={g}>
                <p className="bc-label">{DIVISION[g] ?? g}</p>
                <ul className="grid gap-0.5">
                  {EMAIL_PREVIEWS.filter((p) => p.division === g).map((p) => (
                    <li key={p.id}>
                      <Link href={href(p.id, locale, width)} className="bc-meta bc-ops-wrap" aria-current={p.id === selected.id ? 'true' : undefined} style={p.id === selected.id ? { color: 'hsl(var(--bc-ink))', fontWeight: 600 } : undefined}>
                        {p.name.en}
                        {p.audience === 'internal' ? ' · team' : ''}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>

        <div className="min-w-0">
          <Section title={selected.name.en} meta={<span className="bc-mono">{selected.id}</span>} id="preview">
            <div className="grid gap-4 pt-3">
              <div className="flex flex-wrap items-center gap-3">
                <nav className="bc-seg bc-ops-seg" aria-label="Language">
                  {(['de', 'en'] as const).map((l) =>
                    selected.locales.includes(l) ? (
                      <Link key={l} href={href(selected.id, l, width)} aria-current={locale === l ? 'true' : undefined}>
                        {l === 'de' ? 'Deutsch' : 'English'}
                      </Link>
                    ) : (
                      <span key={l} className="bc-meta" style={{ padding: '0 11px' }} title="This e-mail is sent in German only.">
                        English — not sent
                      </span>
                    )
                  )}
                </nav>
                <nav className="bc-seg bc-ops-seg" aria-label="Width">
                  <Link href={href(selected.id, locale, 'desktop')} aria-current={width === 'desktop' ? 'true' : undefined}>
                    Desktop
                  </Link>
                  <Link href={href(selected.id, locale, 'mobile')} aria-current={width === 'mobile' ? 'true' : undefined}>
                    Mobile
                  </Link>
                </nav>
                <ToneBadge label={selected.audience === 'internal' ? 'Team mail' : 'Guest mail'} tone="neutral" ghost />
                <ToneBadge label="Preview · not sent" tone="caution" ghost />
              </div>

              <div className="bc-meta bc-ops-wrap">
                <strong style={{ color: 'hsl(var(--bc-text))' }}>Subject:</strong> {rendered.subject}
                {rendered.replyTo ? (
                  <>
                    {' · '}
                    <strong style={{ color: 'hsl(var(--bc-text))' }}>Reply-To:</strong> {rendered.replyTo}
                  </>
                ) : null}
              </div>

              <div className="bc-ops-frame-wrap">
                <iframe
                  title={`${selected.name.en} (${locale.toUpperCase()}, ${width})`}
                  sandbox=""
                  srcDoc={html}
                  className="bc-ops-mail-frame"
                  style={{ width: WIDTH[width], maxWidth: '100%' }}
                />
              </div>

              <details className="bc-details" open>
                <summary>Plain-text version</summary>
                <pre className="bc-ops-pre">{rendered.text}</pre>
              </details>
            </div>
          </Section>
        </div>
      </div>
    </>
  );
}
