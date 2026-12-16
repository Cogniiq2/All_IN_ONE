import { z } from 'zod';

/** Waitlist and private-enquiry inputs. Minimal personal data (spec §10). */
export const waitlistInput = z.object({
  edition: z.string().regex(/^[a-z0-9][a-z0-9-]{2,80}$/).optional(),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(200),
  quantity: z.number().int().min(1).max(20).default(1),
  locale: z.enum(['de', 'en']).default('de'),
  consent: z.literal(true),
  website: z.string().max(0).optional(),
  /** Cloudflare Turnstile token; checked by the route only where TURNSTILE_SECRET_KEY is set. */
  turnstile: z.string().max(2048).optional(),
}).strict();

export const ENQUIRY_KINDS = ['private_atelier', 'corporate_atelier', 'private_after_dark', 'other'] as const;

export const enquiryInput = z.object({
  kind: z.enum(ENQUIRY_KINDS),
  groupSize: z.number().int().min(1).max(200),
  preferredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().max(40).optional().or(z.literal('')),
  company: z.string().trim().max(160).optional().or(z.literal('')),
  message: z.string().trim().max(4000).optional().or(z.literal('')),
  locale: z.enum(['de', 'en']).default('de'),
  consent: z.literal(true),
  website: z.string().max(0).optional(),
  /** Cloudflare Turnstile token; checked by the route only where TURNSTILE_SECRET_KEY is set. */
  turnstile: z.string().max(2048).optional(),
}).strict();
