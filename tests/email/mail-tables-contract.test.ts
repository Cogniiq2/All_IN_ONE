import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ATELIER_MAIL_TABLES, CORE_MAIL_TABLES } from '@/lib/email/resend-webhook';

/**
 * The webhook store writes column names that must exist in the migrations.
 * The two packages were written in parallel; this pins them together.
 */
function tableBody(sql: string, table: string): string {
  const start = sql.indexOf(`create table if not exists ${table} (`);
  expect(start, `${table} is created in its migration`).toBeGreaterThan(-1);
  return sql.slice(start, sql.indexOf(');', start));
}

describe('mail event tables match the migrations', () => {
  it('core: bolagio_mail_events links to the delivery by the configured column', () => {
    const sql = readFileSync('supabase/migrations/20261217120000_operations_platform.sql', 'utf8');
    const body = tableBody(sql, CORE_MAIL_TABLES.events);
    expect(body).toMatch(new RegExp(`\\n\\s*${CORE_MAIL_TABLES.deliveryLink}\\s+uuid references ${CORE_MAIL_TABLES.deliveries}\\(id\\)`));
  });

  it('Atelier: atelier.email_events links to the outbox row by the configured column', () => {
    const sql = readFileSync('supabase/atelier/migrations/20261217120000_atelier_operations.sql', 'utf8');
    const body = tableBody(sql, `atelier.${ATELIER_MAIL_TABLES.events}`);
    expect(body).toMatch(new RegExp(`\\n\\s*${ATELIER_MAIL_TABLES.deliveryLink}\\s+uuid references atelier\\.${ATELIER_MAIL_TABLES.deliveries}\\(id\\)`));
  });

  it('both delivery tables carry the columns the store reads and patches', () => {
    const core = readFileSync('supabase/migrations/20261217120000_operations_platform.sql', 'utf8');
    const atelier = readFileSync('supabase/atelier/migrations/20261217120000_atelier_operations.sql', 'utf8');
    for (const col of ['delivery_state', 'delivered_at', 'last_event_at']) {
      expect(core).toContain(col);
      expect(atelier).toContain(`add column if not exists ${col}`);
    }
    expect(atelier).toContain('add column if not exists provider_message_id');
  });
});
