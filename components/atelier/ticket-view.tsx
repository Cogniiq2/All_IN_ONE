'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { CalendarPlus, MapPin } from 'lucide-react';
import { Section } from '@/components/ui-kit/section';
import { atelierCopy as C } from '@/lib/atelier/content';
import { PREVIEW_TICKET_STATES, type PreviewTicketState, type TicketPageView, type TicketView as Ticket } from '@/lib/atelier/ticket-view';
import { ATELIER_VENUE, venueLine } from '@/lib/atelier/venue';
import { PreviewBadge, fmtDay, fmtTime, useAtelierLocale } from './atelier-ui';

/**
 * The ticket page body. Everything it shows comes from the server's live
 * read (props); the QR codes arrive as SVG rendered on the server, and only
 * for tickets that can be used at the door. Mobile first: this page is what
 * a guest opens at the door.
 */
export function TicketView({ view, qr, token, demoState }: { view: TicketPageView; qr: Record<number, string>; token: string; demoState: PreviewTicketState | null }) {
  const { l, t } = useAtelierLocale();
  const e = view.edition;
  const usable = !e.cancelled && view.tickets.some((x) => x.state === 'valid');
  const query = new URLSearchParams({ lang: l, ...(demoState ? { state: demoState } : {}) });
  const calendarHref = `/atelier/tickets/${encodeURIComponent(token)}/calendar.ics?${query.toString()}`;

  const facts: [string, ReactNode][] = [
    [t(C.facts.doors), fmtTime(e.doorsAt, l)],
    [t(C.facts.start), fmtTime(e.startsAt, l)],
    [t(C.facts.end), fmtTime(e.endsAt, l)],
    [t(C.facts.venue), <>{ATELIER_VENUE.name}<br />{venueLine}</>],
    [t(C.ticket.seats), String(view.tickets.length)],
    [t(C.ticket.reference), <span key="ref" className="font-mono">{view.orderNumber}</span>],
  ];

  return (
    <Section>
      <div className="container-narrow pt-16 sm:pt-20" data-ticket-page="true" data-demo={view.demo ? 'true' : undefined}>
        <p className="eyebrow">{C.name} · {t(C.ticket.eyebrow)}</p>
        <h1 className="display-2 mt-5">{t(e.title)}</h1>
        <p className="lede mt-5">
          <span className="capitalize">{fmtDay(e.startsAt, l)}</span> · {fmtTime(e.startsAt, l)}
        </p>
        {e.theme && <p className="mt-2 text-[15px] text-muted-foreground">{t(e.theme)}</p>}

        {view.demo && (
          <div className="mt-6 flex flex-wrap items-baseline gap-3" data-ticket-demo="true">
            <PreviewBadge />
            <p className="text-[14px] leading-relaxed text-muted-foreground">{t(C.ticket.demoNote)}</p>
          </div>
        )}

        {e.cancelled && (
          <p role="status" className="mt-8 border-l-2 pl-4 text-[15px]" style={{ borderColor: 'hsl(var(--destructive))' }}>
            {t(C.ticket.eventCancelled)}
          </p>
        )}

        <dl className="mt-10 border-t" style={{ borderColor: 'hsl(var(--border))' }}>
          {facts.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[7.5rem_1fr] gap-4 border-b py-4 text-[15px]" style={{ borderColor: 'hsl(var(--border))' }}>
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="min-w-0 break-words">{v}</dd>
            </div>
          ))}
        </dl>

        {usable && (
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <a href={calendarHref} download className="cta-secondary" data-ticket-calendar="true">
              <CalendarPlus className="h-4 w-4" aria-hidden="true" /> {t(C.ticket.calendar)}
            </a>
            <a href={ATELIER_VENUE.mapsUrl} target="_blank" rel="noopener noreferrer" className="cta-secondary">
              <MapPin className="h-4 w-4" aria-hidden="true" /> {t(C.ticket.directions)}
            </a>
          </div>
        )}

        <ol className="mt-12 grid gap-6 sm:grid-cols-2" aria-label={t(C.ticket.eyebrow)}>
          {view.tickets.map((ticket) => (
            <TicketCard key={ticket.seq} ticket={ticket} of={view.tickets.length} svg={ticket.scannable ? qr[ticket.seq] : undefined} />
          ))}
        </ol>

        {usable && <p className="mt-8 text-[15px]">{t(C.ticket.door)}</p>}
        <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">{t(C.ticket.live)}</p>

        {view.demo && demoState && <DemoStates current={demoState} />}
      </div>
    </Section>
  );
}

function TicketCard({ ticket, of, svg }: { ticket: Ticket; of: number; svg?: string }) {
  const { t } = useAtelierLocale();
  const valid = ticket.state === 'valid';
  return (
    <li
      className="border p-6"
      style={{ borderColor: 'hsl(var(--border))', borderRadius: 'var(--radius-lg)', background: 'hsl(var(--card))' }}
      data-ticket-state={ticket.state}
    >
      <div className="flex items-baseline justify-between gap-4">
        <span className="label-sm text-muted-foreground">{t(C.ticket.seat(ticket.seq, of))}</span>
        <span className="label-sm" style={{ color: valid ? 'hsl(var(--champagne-dark))' : 'hsl(var(--muted-foreground))' }}>
          {t(C.ticket.states[ticket.state])}
        </span>
      </div>
      {svg ? (
        <>
          <div
            role="img"
            aria-label={t(C.ticket.qrLabel(ticket.seq))}
            className="mx-auto mt-6 w-full max-w-[240px] bg-white p-3 [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
            style={{ borderRadius: 'var(--radius-sm)' }}
            data-ticket-qr="true"
            // Server-rendered by the qrcode library from the ticket code alone.
            dangerouslySetInnerHTML={{ __html: svg }}
          />
          <p className="mt-4 text-center">
            <span className="label-sm block text-muted-foreground">{t(C.ticket.code)}</span>
            <span className="mt-1 block break-all font-mono text-[14px] tracking-wide">{ticket.code}</span>
          </p>
        </>
      ) : (
        <p
          className="mx-auto mt-6 flex aspect-square w-full max-w-[240px] items-center justify-center border border-dashed p-6 text-center text-[14px] leading-relaxed text-muted-foreground"
          style={{ borderColor: 'hsl(var(--border))', borderRadius: 'var(--radius-sm)' }}
          data-ticket-qr="none"
        >
          {t(C.ticket.noQr[ticket.state] ?? C.ticket.noQr.cancelled)}
        </p>
      )}
    </li>
  );
}

/** Staging preview: links to every state the page can show. */
function DemoStates({ current }: { current: PreviewTicketState }) {
  const { t } = useAtelierLocale();
  return (
    <p className="mt-10 flex flex-wrap items-baseline gap-x-4 gap-y-2 border-t pt-6 text-[14px]" style={{ borderColor: 'hsl(var(--border))' }} data-ticket-demo-states="true">
      <span className="label-sm text-muted-foreground">{t(C.ticket.demoStates)}</span>
      {PREVIEW_TICKET_STATES.map((s) =>
        s === current ? (
          <span key={s} aria-current="page" className="text-foreground">{t(C.ticket.states[s])}</span>
        ) : (
          <Link key={s} href={`/atelier/tickets/demo?state=${s}`} className="text-muted-foreground underline underline-offset-2 hover:text-foreground">
            {t(C.ticket.states[s])}
          </Link>
        ),
      )}
    </p>
  );
}
