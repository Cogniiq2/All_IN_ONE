'use client';

import { useI18n } from '@/lib/i18n';
import { Reveal } from '@/components/ui-kit/reveal';
import { CtaLink } from '@/components/ui-kit/cta';
import { ATELIER_SITE, atelierCopy as C } from '@/lib/atelier/content';

/**
 * Chapter III on the homepage — one editorial band, no dates, no prices
 * (those live on /atelier, read from the database). Rendered only once the
 * owners announce the Atelier (ATELIER_SITE.announced) — or on the staging
 * preview, whose homepage passes `visible` (app/(site)/staging-preview-home).
 */
export function AtelierSection({ visible = ATELIER_SITE.announced }: { visible?: boolean }) {
  const { locale } = useI18n();
  const l = locale === 'en' ? 'en' : 'de';
  if (!visible) return null;
  return (
    <section className="section-pad" style={{ background: 'hsl(var(--ink))' }} aria-labelledby="atelier-chapter">
      <div className="container-luxury grid gap-10 lg:grid-cols-[1fr_1.2fr] lg:items-end">
        <Reveal>
          <p className="eyebrow-on-dark">{C.chapter[l]} · {C.subtitle}</p>
          <div className="rule-gold mt-4 mb-6" aria-hidden="true" />
          <h2 id="atelier-chapter" className="display-2" style={{ color: 'hsl(var(--on-dark))' }}>{C.name}</h2>
          <p className="label-sm mt-5" style={{ color: 'hsl(var(--on-dark-gold))' }}>{C.collaboration[l]}</p>
        </Reveal>
        <Reveal>
          <p className="text-[17px] leading-relaxed" style={{ color: 'hsl(var(--on-dark-muted))' }}>{C.hero.lede[l]}</p>
          <div className="mt-8">
            <CtaLink href="/atelier" invert withArrow>{l === 'de' ? 'Das Atelier entdecken' : 'Discover the Atelier'}</CtaLink>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
