-- ============================================================================
-- 011_create_bbm_stores_and_visits.sql
-- Entidad mínima de punto de venta (sucursal) y visita.
-- Diseño: docs/stores-visits.md
-- Requiere: 009 (bbm_accounts / bbm_clients) — bbm_stores y bbm_visits cuelgan
--           de bbm_clients.id (UUID), igual que el resto de datos de negocio.
--
-- Qué hace:
--   1. Crea bbm_stores (sucursal) y bbm_visits (visita).
--   2. Agrega visit_id (nullable) a bbm_ubiqo_captures y bbm_incidences, para
--      colgar cada foto de una visita sin tocar lo que ya existe.
--   3. Backfill idempotente: crea una visita por captura Ubiqo existente y
--      amarra las fotos ya guardadas a esa visita.
--   4. Triggers: toda foto nueva queda amarrada a su visita automáticamente,
--      sin cambios en el pipeline de ingesta.
--
-- Política: migración aditiva. No elimina columnas, filas ni tablas, y no
-- agrega constraints NOT NULL a tablas con datos. Se puede correr dos veces.
-- ============================================================================

-- ── 1. Sucursales (punto de venta) ──────────────────────────────────────────
-- Una sucursal pertenece a un cliente. name_key es el nombre normalizado
-- (lower(btrim(name))) y es la clave de dedupe: es la misma regla que usa el
-- ingesto al resolver el texto de tienda contra esta tabla.
CREATE TABLE IF NOT EXISTS bbm_stores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES bbm_clients(id) ON DELETE CASCADE,
  code TEXT,                    -- código de tienda del cliente (ej. '0451'); opcional
  name TEXT NOT NULL,           -- nombre visible de la sucursal
  name_key TEXT NOT NULL,       -- lower(btrim(name)) — clave de dedupe
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_stores_client_name_key
  ON bbm_stores (client_id, name_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_stores_client_code
  ON bbm_stores (client_id, code) WHERE code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_stores_client_id ON bbm_stores (client_id);

COMMENT ON TABLE bbm_stores IS 'Punto de venta (sucursal) por cliente. Reemplaza el texto libre store_name como dimensión de reporte.';

-- ── 2. Visitas ──────────────────────────────────────────────────────────────
-- Una visita es una captura de campo: un auditor, una sucursal, una fecha.
-- source_ref guarda el identificador de origen normalizado (para Ubiqo, el
-- UUID de la captura = ubiqo_grupo / ubiqo_capture_id), y es la clave de
-- idempotencia: dos fotos de la misma captura caen en la misma visita.
--
-- store_id es NULLABLE a propósito: el payload actual de Ubiqo no trae campo
-- de tienda (ver docs/stores-visits.md §4), así que la visita puede existir
-- sin sucursal asignada hasta que el dato llegue o se asigne a mano.
CREATE TABLE IF NOT EXISTS bbm_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES bbm_clients(id) ON DELETE CASCADE,
  store_id UUID REFERENCES bbm_stores(id) ON DELETE SET NULL,
  visited_at TIMESTAMPTZ NOT NULL,   -- fecha de la visita (de la captura)
  auditor TEXT,                      -- quién auditó (alias del promotor en Ubiqo)
  source TEXT NOT NULL DEFAULT 'ubiqo',
  source_ref TEXT,                   -- identificador de origen normalizado (lower(btrim()))
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT bbm_visits_source_check CHECK (source IN ('ubiqo', 'manual')),
  CONSTRAINT bbm_visits_ubiqo_ref_check CHECK (source <> 'ubiqo' OR source_ref IS NOT NULL)
);

-- Una sola visita por (cliente, captura de origen). Los manuales (sin
-- source_ref) no se deduplican.
CREATE UNIQUE INDEX IF NOT EXISTS idx_visits_client_source_ref
  ON bbm_visits (client_id, source_ref) WHERE source_ref IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_visits_store_date
  ON bbm_visits (store_id, visited_at DESC);

CREATE INDEX IF NOT EXISTS idx_visits_client_date
  ON bbm_visits (client_id, visited_at DESC);

COMMENT ON TABLE bbm_visits IS 'Visita de campo: una captura por sucursal, con fecha y auditor. Agrupa las fotos de esa visita.';

-- ── 3. Colgar las fotos de una visita ───────────────────────────────────────
-- Nullable: las fotos existentes siguen funcionando tal cual, y una fila sin
-- cliente (tenant sin resolver) se queda sin visita en lugar de inventarla.
ALTER TABLE bbm_ubiqo_captures
  ADD COLUMN IF NOT EXISTS visit_id UUID REFERENCES bbm_visits(id) ON DELETE SET NULL;

ALTER TABLE bbm_incidences
  ADD COLUMN IF NOT EXISTS visit_id UUID REFERENCES bbm_visits(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ubiqo_captures_visit ON bbm_ubiqo_captures (visit_id);
CREATE INDEX IF NOT EXISTS idx_incidences_visit ON bbm_incidences (visit_id);

COMMENT ON COLUMN bbm_ubiqo_captures.visit_id IS 'Visita a la que pertenece la foto (bbm_visits). NULL solo si el tenant no se pudo resolver.';
COMMENT ON COLUMN bbm_incidences.visit_id IS 'Visita a la que pertenece la captura comparada (bbm_visits). NULL en cargas manuales sin folio Ubiqo.';

-- ── 4. Backfill (idempotente) ───────────────────────────────────────────────

-- 4a. Una visita por captura Ubiqo existente. Fecha = la más temprana de las
--     fotos de la captura (cae a created_at si el dato viniera vacío).
INSERT INTO bbm_visits (client_id, visited_at, auditor, source, source_ref)
SELECT c.client_id,
       COALESCE(min(c.photo_captured_at), min(c.created_at), now()),
       NULLIF(btrim(max(c.ubiqo_alias)), ''),
       'ubiqo',
       lower(btrim(c.ubiqo_grupo::text))
FROM bbm_ubiqo_captures c
WHERE c.client_id IS NOT NULL
  AND c.ubiqo_grupo IS NOT NULL
GROUP BY c.client_id, lower(btrim(c.ubiqo_grupo::text))
ON CONFLICT (client_id, source_ref) WHERE source_ref IS NOT NULL DO NOTHING;

-- 4b. Visitas de incidencias cuyo folio Ubiqo no tiene fotos en
--     bbm_ubiqo_captures (p. ej. capturas que solo pasaron por el pipeline de
--     planogramas). El ON CONFLICT las une con las de 4a cuando sí coinciden.
INSERT INTO bbm_visits (client_id, visited_at, auditor, source, source_ref)
SELECT i.client_id,
       COALESCE(min(i.photo_captured_at), min(i.created_at), now()),
       NULLIF(btrim(max(i.promoter_name)), ''),
       'ubiqo',
       lower(btrim(i.ubiqo_capture_id))
FROM bbm_incidences i
WHERE i.client_id IS NOT NULL
  AND i.ubiqo_capture_id IS NOT NULL
  AND btrim(i.ubiqo_capture_id) <> ''
GROUP BY i.client_id, lower(btrim(i.ubiqo_capture_id))
ON CONFLICT (client_id, source_ref) WHERE source_ref IS NOT NULL DO NOTHING;

-- 4c. Sucursales a partir del texto de tienda que sí es una tienda.
--     OJO: hoy bbm_incidences.store_name se llena con captura.alias, que es el
--     NOMBRE DEL PROMOTOR (src/lib/pipeline/planogram.ts:245 y
--     src/app/api/planogram/webhook/route.ts:145, con su TODO). Por eso este
--     paso NO crea sucursal cuando store_name es igual a promoter_name: serían
--     sucursales fantasma, una por promotor. Solo nacen sucursales de filas
--     donde el texto de tienda realmente no es el promotor (cargas manuales o
--     datos ya corregidos).
INSERT INTO bbm_stores (client_id, name, name_key)
SELECT DISTINCT i.client_id, btrim(i.store_name), lower(btrim(i.store_name))
FROM bbm_incidences i
WHERE i.client_id IS NOT NULL
  AND i.store_name IS NOT NULL
  AND btrim(i.store_name) <> ''
  AND (i.promoter_name IS NULL
       OR lower(btrim(i.store_name)) <> lower(btrim(i.promoter_name)))
ON CONFLICT (client_id, name_key) DO NOTHING;

-- 4d. Amarrar fotos existentes a su visita (solo donde falta).
UPDATE bbm_ubiqo_captures c
SET visit_id = v.id
FROM bbm_visits v
WHERE c.visit_id IS NULL
  AND c.client_id IS NOT NULL
  AND c.ubiqo_grupo IS NOT NULL
  AND v.client_id = c.client_id
  AND v.source_ref = lower(btrim(c.ubiqo_grupo::text));

UPDATE bbm_incidences i
SET visit_id = v.id
FROM bbm_visits v
WHERE i.visit_id IS NULL
  AND i.client_id IS NOT NULL
  AND i.ubiqo_capture_id IS NOT NULL
  AND btrim(i.ubiqo_capture_id) <> ''
  AND v.client_id = i.client_id
  AND v.source_ref = lower(btrim(i.ubiqo_capture_id));

-- 4e. Asignar sucursal a las visitas cuyo texto de tienda resolvió a una
--     sucursal real en 4c.
UPDATE bbm_visits v
SET store_id = s.id
FROM bbm_incidences i
JOIN bbm_stores s
  ON s.client_id = i.client_id
 AND s.name_key = lower(btrim(i.store_name))
WHERE v.store_id IS NULL
  AND i.client_id IS NOT NULL
  AND i.ubiqo_capture_id IS NOT NULL
  AND btrim(i.ubiqo_capture_id) <> ''
  AND v.client_id = i.client_id
  AND v.source_ref = lower(btrim(i.ubiqo_capture_id));

-- ── 5. Alta automática de visitas para fotos nuevas ─────────────────────────
-- El pipeline de ingesta no se toca: el trigger resuelve (o crea) la visita
-- del grupo de captura y la estampa en la fila. Si la fila ya trae visit_id
-- explícito, se respeta.

CREATE OR REPLACE FUNCTION bbm_ensure_visit(
  p_client_id UUID,
  p_source_ref TEXT,
  p_visited_at TIMESTAMPTZ,
  p_auditor TEXT
) RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
  v_ref TEXT := lower(btrim(coalesce(p_source_ref, '')));
  v_id UUID;
BEGIN
  IF p_client_id IS NULL OR v_ref = '' THEN
    RETURN NULL;  -- sin cliente o sin referencia no hay visita que crear
  END IF;

  SELECT id INTO v_id
  FROM bbm_visits
  WHERE client_id = p_client_id AND source_ref = v_ref;

  IF v_id IS NOT NULL THEN
    -- Completa el auditor si la visita se creó antes sin él.
    IF btrim(coalesce(p_auditor, '')) <> '' THEN
      UPDATE bbm_visits
      SET auditor = btrim(p_auditor)
      WHERE id = v_id AND auditor IS NULL;
    END IF;
    RETURN v_id;
  END IF;

  INSERT INTO bbm_visits (client_id, visited_at, auditor, source, source_ref)
  VALUES (
    p_client_id,
    COALESCE(p_visited_at, now()),
    NULLIF(btrim(coalesce(p_auditor, '')), ''),
    'ubiqo',
    v_ref
  )
  ON CONFLICT (client_id, source_ref) WHERE source_ref IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN  -- carrera: otra transacción la creó primero
    SELECT id INTO v_id
    FROM bbm_visits
    WHERE client_id = p_client_id AND source_ref = v_ref;
  END IF;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION bbm_ensure_visit(UUID, TEXT, TIMESTAMPTZ, TEXT) IS
  'Devuelve la visita (cliente, source_ref) creándola si no existe. Usada por los triggers de alta de fotos y disponible para el ingest.';

CREATE OR REPLACE FUNCTION bbm_set_visit_id_capture()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.visit_id IS NULL AND NEW.client_id IS NOT NULL AND NEW.ubiqo_grupo IS NOT NULL THEN
    NEW.visit_id := bbm_ensure_visit(
      NEW.client_id,
      NEW.ubiqo_grupo::text,
      NEW.photo_captured_at,
      NEW.ubiqo_alias
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ubiqo_captures_set_visit ON bbm_ubiqo_captures;
CREATE TRIGGER trg_ubiqo_captures_set_visit
  BEFORE INSERT ON bbm_ubiqo_captures
  FOR EACH ROW
  EXECUTE FUNCTION bbm_set_visit_id_capture();

CREATE OR REPLACE FUNCTION bbm_set_visit_id_incidence()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.visit_id IS NULL
     AND NEW.client_id IS NOT NULL
     AND NEW.ubiqo_capture_id IS NOT NULL
     AND btrim(NEW.ubiqo_capture_id) <> '' THEN
    NEW.visit_id := bbm_ensure_visit(
      NEW.client_id,
      NEW.ubiqo_capture_id,
      NEW.photo_captured_at,
      NEW.promoter_name
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_incidences_set_visit ON bbm_incidences;
CREATE TRIGGER trg_incidences_set_visit
  BEFORE INSERT ON bbm_incidences
  FOR EACH ROW
  EXECUTE FUNCTION bbm_set_visit_id_incidence();

-- ── 6. RLS — defensa en profundidad (mismo patrón que 009) ──────────────────
-- No es la barrera primaria: el enforcement vive en src/lib/tenant/scope.ts.
ALTER TABLE bbm_stores ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'bbm_stores'
      AND policyname = 'bbm_stores_tenant_isolation'
  ) THEN
    CREATE POLICY bbm_stores_tenant_isolation ON bbm_stores
      FOR ALL
      USING (client_id IS NOT NULL);
  END IF;
END
$$;

ALTER TABLE bbm_visits ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'bbm_visits'
      AND policyname = 'bbm_visits_tenant_isolation'
  ) THEN
    CREATE POLICY bbm_visits_tenant_isolation ON bbm_visits
      FOR ALL
      USING (client_id IS NOT NULL);
  END IF;
END
$$;

-- ============================================================================
-- Rollback
-- ============================================================================
-- DROP TRIGGER IF EXISTS trg_incidences_set_visit ON bbm_incidences;
-- DROP TRIGGER IF EXISTS trg_ubiqo_captures_set_visit ON bbm_ubiqo_captures;
-- DROP FUNCTION IF EXISTS bbm_set_visit_id_incidence();
-- DROP FUNCTION IF EXISTS bbm_set_visit_id_capture();
-- DROP FUNCTION IF EXISTS bbm_ensure_visit(UUID, TEXT, TIMESTAMPTZ, TEXT);
-- ALTER TABLE bbm_incidences DROP COLUMN IF EXISTS visit_id;
-- ALTER TABLE bbm_ubiqo_captures DROP COLUMN IF EXISTS visit_id;
-- DROP TABLE IF EXISTS bbm_visits;
-- DROP TABLE IF EXISTS bbm_stores;
-- ============================================================================
-- Asignación manual de sucursal (operador) — una visita sin sucursal se
-- resuelve creando la sucursal y apuntando la visita:
--
--   INSERT INTO bbm_stores (client_id, code, name, name_key)
--   VALUES ('<client-uuid>', '0451', 'Soriana Centro', lower(btrim('Soriana Centro')))
--   ON CONFLICT (client_id, name_key) DO NOTHING;
--
--   UPDATE bbm_visits v SET store_id = s.id
--   FROM bbm_stores s
--   WHERE v.client_id = '<client-uuid>'
--     AND s.client_id = v.client_id
--     AND s.name_key = lower(btrim('<Soriana Centro>'))
--     AND v.store_id IS NULL;
-- ============================================================================
