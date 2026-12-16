import type { ReactNode } from 'react';
import { PreviewBanner } from '@/components/atelier/atelier-ui';
import { atelierConfig } from '@/lib/atelier/config';

// The preview banner follows the RUNTIME configuration (APP_ENV, ATELIER_PREVIEW),
// never a value baked in at build time.
export const dynamic = 'force-dynamic';

/** /atelier/* — inside the website's own layout (navbar, footer, fonts). */
export default function AtelierLayout({ children }: { children: ReactNode }) {
  const preview = atelierConfig().preview;
  return (
    <div data-area="atelier" data-preview={preview ? 'true' : undefined}>
      {children}
      {preview && <PreviewBanner />}
    </div>
  );
}
