import type { DeliveryResult } from '@/lib/gallery/enquiry';

/**
 * What the enquiry routes use instead of n8n on the preview Worker (APP_ENV=preview):
 * no I/O at all, so the form's validation and thank-you page can be reviewed while
 * nothing leaves the Worker. The route answers `status: 'preview'` (Galerie: 'test'),
 * never 'delivered', so no screen claims the enquiry arrived anywhere.
 */
export async function previewDeliver(): Promise<DeliveryResult> {
  return { accepted: true };
}

/** A fixed, recognisable demo reference in the ledger's shape (the demo data's ENQ-VRSC-… series); never issued by the ledger. */
export const PREVIEW_ENQUIRY_REFERENCE = 'ENQ-VRSC-0000';
