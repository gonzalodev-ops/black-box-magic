import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Contrato de la migración 011 sobre el texto del SQL.
 *
 * Las pruebas de comportamiento (backfill, triggers, tenencia, idempotencia)
 * corren contra un Postgres real con supabase/tests/run-011.sh. Estas de aquí
 * son las que sí corren en `npm test`, y protegen las reglas que no se ven en
 * un diff: la migración es aditiva, idempotente y no inventa sucursales.
 */

const MIGRATIONS_DIR = path.resolve(__dirname, '../../../../supabase/migrations');
const MIGRATION_011 = path.join(MIGRATIONS_DIR, '011_create_bbm_stores_and_visits.sql');
const MIGRATION_009 = path.join(MIGRATIONS_DIR, '009_create_bbm_tenancy.sql');

/** SQL sin las líneas comentadas (el bloque de rollback vive en comentarios). */
function executableSql(file: string): string {
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
}

describe('migración 011 — forma del archivo', () => {
  it('existe y sigue la numeración de la carpeta', () => {
    expect(fs.existsSync(MIGRATION_011)).toBe(true);
    expect(path.basename(MIGRATION_011)).toMatch(/^011_/);
  });

  it('solo agrega: no borra tablas, columnas ni filas', () => {
    const sql = executableSql(MIGRATION_011);
    expect(sql).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(sql).not.toMatch(/\bDROP\s+COLUMN\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
  });

  it('las tablas nuevas se crean con IF NOT EXISTS (idempotente)', () => {
    const sql = executableSql(MIGRATION_011);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS bbm_stores/i);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS bbm_visits/i);
  });

  it('a las tablas con datos solo les agrega columnas nullable con IF NOT EXISTS', () => {
    const sql = executableSql(MIGRATION_011);
    const alterBlocks = sql.match(/ALTER TABLE (bbm_ubiqo_captures|bbm_incidences)[\s\S]*?;/gi) ?? [];
    expect(alterBlocks.length).toBeGreaterThan(0);

    for (const block of alterBlocks) {
      expect(block).toMatch(/ADD COLUMN IF NOT EXISTS visit_id UUID REFERENCES bbm_visits\(id\)/i);
      expect(block).not.toMatch(/SET NOT NULL/i);
      expect(block).not.toMatch(/ALTER COLUMN/i);
      // visit_id nullable: las fotos que ya existen siguen funcionando
      expect(block).not.toMatch(/visit_id[^;]*NOT NULL/i);
    }
  });

  it('no usa CREATE POLICY IF NOT EXISTS (no existe en Postgres)', () => {
    for (const file of [MIGRATION_011, MIGRATION_009]) {
      expect(executableSql(file)).not.toMatch(/CREATE POLICY IF NOT EXISTS/i);
    }
  });

  it('deja las tablas nuevas con RLS activo, como el resto de datos de negocio', () => {
    const sql = executableSql(MIGRATION_011);
    expect(sql).toMatch(/ALTER TABLE bbm_stores ENABLE ROW LEVEL SECURITY/i);
    expect(sql).toMatch(/ALTER TABLE bbm_visits ENABLE ROW LEVEL SECURITY/i);
  });
});

describe('migración 011 — claves del modelo', () => {
  const sql = executableSql(MIGRATION_011);

  it('una sucursal por (cliente, nombre normalizado)', () => {
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS idx_stores_client_name_key\s+ON bbm_stores \(client_id, name_key\)/i);
  });

  it('una visita por (cliente, referencia de origen)', () => {
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS idx_visits_client_source_ref\s+ON bbm_visits \(client_id, source_ref\) WHERE source_ref IS NOT NULL/i
    );
  });

  it('las dos tablas de fotos quedan indexadas por visita', () => {
    expect(sql).toMatch(/ON bbm_ubiqo_captures \(visit_id\)/i);
    expect(sql).toMatch(/ON bbm_incidences \(visit_id\)/i);
  });

  it('la visita puede existir sin sucursal (store_id nullable)', () => {
    expect(sql).toMatch(/store_id UUID REFERENCES bbm_stores\(id\) ON DELETE SET NULL/i);
    expect(sql).not.toMatch(/store_id UUID NOT NULL/i);
  });
});

describe('migración 011 — reglas de datos', () => {
  const sql = executableSql(MIGRATION_011);

  it('el backfill de sucursales descarta el texto que es el nombre del promotor', () => {
    expect(sql).toMatch(/lower\(btrim\(i\.store_name\)\) <> lower\(btrim\(i\.promoter_name\)\)/i);
  });

  it('los triggers respetan un visit_id explícito', () => {
    const guards = sql.match(/IF NEW\.visit_id IS NULL/gi) ?? [];
    expect(guards.length).toBe(2);
  });

  it('los triggers no crean visitas sin cliente', () => {
    expect(sql).toMatch(/NEW\.client_id IS NOT NULL AND NEW\.ubiqo_grupo IS NOT NULL/i);
    expect(sql).toMatch(/NEW\.client_id IS NOT NULL\s+AND NEW\.ubiqo_capture_id IS NOT NULL/i);
  });

  it('la visita toma fecha y auditor de la captura', () => {
    expect(sql).toMatch(/COALESCE\(p_visited_at, now\(\)\)/i);
    expect(sql).toMatch(/NEW\.ubiqo_alias/i);
    expect(sql).toMatch(/NEW\.promoter_name/i);
  });
});
