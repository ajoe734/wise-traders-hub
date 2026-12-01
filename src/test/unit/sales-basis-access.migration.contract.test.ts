import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync('drizzle/migrations/0079_restrict_sales_basis_to_backend.sql', 'utf8');
const statements = migration.split(';').map((statement) => statement.trim());

describe('sales basis backend-only access', () => {
  it('removes both legacy unrestricted read policies', () => {
    for (const policy of ['tw_sales_basis_authenticated_read', 'sales basis public read']) {
      expect(statements).toContain(`DROP POLICY IF EXISTS "${policy}" ON public.tw_sales_basis`);
    }
    expect(migration).not.toMatch(/CREATE\s+POLICY/i);
  });

  it('denies every direct privilege to public, visitors and members', () => {
    expect(statements).toContain('REVOKE ALL PRIVILEGES ON TABLE public.tw_sales_basis FROM PUBLIC, anon, authenticated');
    expect(statements).toContain('ALTER TABLE public.tw_sales_basis ENABLE ROW LEVEL SECURITY');
    expect(migration).toContain("ARRAY['anon','authenticated']");
    expect(migration).toContain("ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']");
    // Later migrations must not silently reopen direct access.
    for (const file of readdirSync('drizzle/migrations').filter((name) => /^\d+.*\.sql$/.test(name) && name >= '0079_')) {
      const sql = readFileSync(`drizzle/migrations/${file}`, 'utf8').replace(/--[^\n]*/g, '');
      const grants = sql.match(/GRANT\b[^;]*\btw_sales_basis\b[^;]*;/gi) ?? [];
      for (const grant of grants) expect(grant).not.toMatch(/\bTO\b[^;]*\b(PUBLIC|anon|authenticated)\b/i);
      expect(sql).not.toMatch(/CREATE\s+POLICY[^;]*\bON\s+public\.tw_sales_basis\b/i);
    }
  });

  it('preserves backend reads and writes and member peer lookup', () => {
    expect(statements).toContain('GRANT ALL PRIVILEGES ON TABLE public.tw_sales_basis TO service_role');
    expect(migration).toContain("has_function_privilege('authenticated','public.valuation_peer_multiples(text[])','EXECUTE')");
    expect(migration).not.toMatch(/REVOKE[^;]*ON\s+FUNCTION/i);
  });

  it('does not modify data or unrelated access rules', () => {
    expect(migration).not.toMatch(/\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|TRUNCATE\s+TABLE|DROP\s+TABLE)\b/i);
    const affectedTables = [...migration.matchAll(/(?:ON\s+(?:TABLE\s+)?|ALTER\s+TABLE\s+)public\.(\w+)/gi)].map((match) => match[1]);
    expect(affectedTables.length).toBeGreaterThan(0);
    expect(new Set(affectedTables)).toEqual(new Set(['tw_sales_basis']));
  });
});