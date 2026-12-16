import type { ReactNode } from 'react';

/** /atelier/* — inside the website's own layout (navbar, footer, fonts). */
export default function AtelierLayout({ children }: { children: ReactNode }) {
  return <div data-area="atelier">{children}</div>;
}
