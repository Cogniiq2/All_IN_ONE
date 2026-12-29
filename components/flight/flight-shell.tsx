'use client';

/**
 * The frame around the flight: the same providers and dialogs as the rest of
 * the site, with a quieter header.
 *
 * The site's navbar turns into an ivory bar as soon as a page is scrolled,
 * which would sit across the evening sky for the whole flight. This header has
 * no ground of its own and follows the picture behind it instead. Everything
 * it opens — enquiry, details — is the site's own dialog.
 */
import type { ReactNode } from 'react';
import { I18nProvider } from '@/lib/i18n';
import { StayProvider } from '@/lib/booking/stay-context';
import { EnquiryStateProvider } from '@/components/enquiry/enquiry-context';
import { EnquiryDialog } from '@/components/enquiry/enquiry-dialog';
import { UnitFlowProvider } from '@/components/units/unit-flow-context';
import { UnitDetailModal } from '@/components/units/unit-detail-modal';
import { BookingModal } from '@/components/booking/booking-modal';
import { AppointmentModal } from '@/components/rental/appointment-modal';
import { Footer } from '@/components/layout/footer';

export function FlightShell({ children }: { children: ReactNode }) {
  return (
    <I18nProvider>
      <EnquiryStateProvider>
        <StayProvider>
          <UnitFlowProvider>
            <a href="#main" className="skip-link">
              Zum Inhalt springen
            </a>
            <main id="main">{children}</main>
            <Footer />
            <EnquiryDialog />
            <UnitDetailModal />
            <BookingModal />
            <AppointmentModal />
          </UnitFlowProvider>
        </StayProvider>
      </EnquiryStateProvider>
    </I18nProvider>
  );
}
