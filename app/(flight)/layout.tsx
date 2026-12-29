import { FlightShell } from '@/components/flight/flight-shell';
import { JsonLd, organizationSchema } from '@/components/shared/json-ld';

/** Pages that bring their own full-screen staging instead of the site navbar. */
export default function FlightLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <JsonLd data={organizationSchema} />
      <FlightShell>{children}</FlightShell>
    </>
  );
}
