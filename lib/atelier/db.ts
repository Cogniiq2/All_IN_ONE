import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { atelierConfig } from './config';

/**
 * The Atelier's service-role client — its OWN Supabase project, schema
 * `atelier`. The only door to Atelier data; `server-only` makes a client
 * import a build error. Never the accommodation client (lib/supabase).
 */
let cached: { url: string; client: SupabaseClient<any, 'atelier', any> } | null = null;

export function atelierDb(): SupabaseClient<any, 'atelier', any> {
  const { database } = atelierConfig();
  if (!database.url || !database.serviceRoleKey) throw new Error('Atelier database is not configured');
  if (cached && cached.url === database.url) return cached.client;
  const client = createClient<any, 'atelier', any>(database.url, database.serviceRoleKey, {
    db: { schema: 'atelier' },
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: { 'x-application-name': 'bolagio-atelier' },
      fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
    },
  });
  cached = { url: database.url, client };
  return client;
}

export function isAtelierDbConfigured(): boolean {
  return atelierConfig().database.configured;
}
