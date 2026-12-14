-- ============================================================================
-- 011_assertions.sql
-- Pruebas de la migración 011 sobre los fixtures legacy (011_fixtures_legacy.sql).
-- Se corre DESPUÉS de aplicar 011 dos veces (idempotencia).
-- Cualquier expectativa rota aborta con RAISE EXCEPTION.
-- Ver supabase/tests/run-011.sh
-- ============================================================================

\set ON_ERROR_STOP on

-- ── 1. No se pierden filas ─────────────────────────────────────────────────
DO $$
DECLARE
  v_captures INT;
  v_incidences INT;
BEGIN
  SELECT count(*) INTO v_captures FROM bbm_ubiqo_captures;
  SELECT count(*) INTO v_incidences FROM bbm_incidences;
  IF v_captures <> 5 THEN
    RAISE EXCEPTION 'capturas: esperaba 5, hay %', v_captures;
  END IF;
  IF v_incidences <> 4 THEN
    RAISE EXCEPTION 'incidencias: esperaba 4, hay %', v_incidences;
  END IF;
END
$$;

-- ── 2. Sucursales: solo las reales, ninguna inventada del nombre del promotor ─
DO $$
DECLARE
  v_count INT;
  v_ghost INT;
BEGIN
  SELECT count(*) INTO v_count FROM bbm_stores;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'sucursales: esperaba 2 (soriana centro, walmart norte), hay %', v_count;
  END IF;

  SELECT count(*) INTO v_ghost
  FROM bbm_stores
  WHERE name_key IN ('galindo ramos patricia', 'perez lopez juan', 'soto maria');
  IF v_ghost <> 0 THEN
    RAISE EXCEPTION 'se crearon % sucursales a partir del nombre del promotor', v_ghost;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM bbm_stores
    WHERE client_id = 'c0000000-0000-0000-0000-000000000001'
      AND name_key = 'soriana centro'
  ) THEN
    RAISE EXCEPTION 'falta la sucursal soriana centro del cliente fotl';
  END IF;
END
$$;

-- ── 3. Una visita por captura con cliente (G1, G2, G4) + G5 (solo incidencia) ─
DO $$
DECLARE
  v_visits INT;
BEGIN
  SELECT count(*) INTO v_visits FROM bbm_visits;
  IF v_visits <> 4 THEN
    RAISE EXCEPTION 'visitas: esperaba 4 (G1, G2, G4, G5), hay %', v_visits;
  END IF;

  IF EXISTS (
    SELECT 1 FROM bbm_visits
    WHERE source_ref = 'b0000000-0000-0000-0000-000000000003'
  ) THEN
    RAISE EXCEPTION 'se creó visita para una captura sin cliente (G3)';
  END IF;
END
$$;

-- ── 4. Las fotos quedan colgadas de su visita ──────────────────────────────
DO $$
DECLARE
  v_null INT;
  v_visits_g1 INT;
BEGIN
  SELECT count(*) INTO v_null
  FROM bbm_ubiqo_captures
  WHERE client_id IS NOT NULL AND visit_id IS NULL;
  IF v_null <> 0 THEN
    RAISE EXCEPTION '% capturas con cliente quedaron sin visita', v_null;
  END IF;

  SELECT count(*) INTO v_null
  FROM bbm_ubiqo_captures
  WHERE ubiqo_grupo = 'b0000000-0000-0000-0000-000000000003' AND visit_id IS NOT NULL;
  IF v_null <> 0 THEN
    RAISE EXCEPTION 'la captura sin cliente (G3) quedó con visita';
  END IF;

  -- Las dos fotos de G1 comparten la misma visita
  SELECT count(DISTINCT visit_id) INTO v_visits_g1
  FROM bbm_ubiqo_captures
  WHERE ubiqo_grupo = 'b0000000-0000-0000-0000-000000000001';
  IF v_visits_g1 <> 1 THEN
    RAISE EXCEPTION 'las fotos de G1 cayeron en % visitas distintas', v_visits_g1;
  END IF;
END
$$;

-- ── 5. Fecha y auditor de la visita ────────────────────────────────────────
DO $$
DECLARE
  v_visit bbm_visits;
  v_g4 bbm_visits;
BEGIN
  SELECT v.* INTO v_visit
  FROM bbm_visits v
  WHERE v.source_ref = 'b0000000-0000-0000-0000-000000000001';

  IF v_visit.visited_at <> '2026-06-01 15:00:00+00'::timestamptz THEN
    RAISE EXCEPTION 'G1: visited_at = %, esperaba la foto más temprana (15:00)', v_visit.visited_at;
  END IF;
  IF v_visit.auditor <> 'GALINDO RAMOS PATRICIA' THEN
    RAISE EXCEPTION 'G1: auditor = %, esperaba GALINDO RAMOS PATRICIA', v_visit.auditor;
  END IF;
  IF v_visit.store_id IS NOT NULL THEN
    RAISE EXCEPTION 'G1: no debía tener sucursal asignada';
  END IF;
  IF v_visit.client_id <> 'c0000000-0000-0000-0000-000000000001' THEN
    RAISE EXCEPTION 'G1: client_id incorrecto (%)', v_visit.client_id;
  END IF;

  SELECT v.* INTO v_g4
  FROM bbm_visits v
  WHERE v.source_ref = 'b0000000-0000-0000-0000-000000000004';
  IF v_g4.visited_at <> '2026-06-04 09:00:00+00'::timestamptz THEN
    RAISE EXCEPTION 'G4: visited_at = %, esperaba created_at (2026-06-04 09:00)', v_g4.visited_at;
  END IF;
  IF v_g4.auditor <> 'SOTO MARIA' THEN
    RAISE EXCEPTION 'G4: auditor = %, esperaba SOTO MARIA', v_g4.auditor;
  END IF;
END
$$;

-- ── 6. La visita de G5 nace de la incidencia y sí tiene sucursal ────────────
DO $$
DECLARE
  v_visit bbm_visits;
  v_store TEXT;
BEGIN
  SELECT v.* INTO v_visit
  FROM bbm_visits v
  WHERE v.source_ref = 'b0000000-0000-0000-0000-000000000005';

  IF v_visit.id IS NULL THEN
    RAISE EXCEPTION 'G5: no se creó la visita desde la incidencia';
  END IF;
  IF v_visit.visited_at <> '2026-06-05 12:00:00+00'::timestamptz THEN
    RAISE EXCEPTION 'G5: visited_at = %', v_visit.visited_at;
  END IF;
  IF v_visit.auditor <> 'SOTO MARIA' THEN
    RAISE EXCEPTION 'G5: auditor = %', v_visit.auditor;
  END IF;

  SELECT name INTO v_store FROM bbm_stores WHERE id = v_visit.store_id;
  IF v_store IS DISTINCT FROM 'SORIANA CENTRO' THEN
    RAISE EXCEPTION 'G5: sucursal = %, esperaba SORIANA CENTRO', v_store;
  END IF;
END
$$;

-- ── 7. Incidencias: se unen a la visita de su grupo; las manuales quedan sin visita
DO $$
DECLARE
  v_i1 UUID;
  v_g1 UUID;
  v_manual INT;
BEGIN
  SELECT visit_id INTO v_i1 FROM bbm_incidences
  WHERE ubiqo_capture_id = 'b0000000-0000-0000-0000-000000000001';

  SELECT id INTO v_g1 FROM bbm_visits
  WHERE source_ref = 'b0000000-0000-0000-0000-000000000001';

  IF v_i1 IS DISTINCT FROM v_g1 THEN
    RAISE EXCEPTION 'I1 no quedó en la misma visita que las capturas G1';
  END IF;

  SELECT count(*) INTO v_manual FROM bbm_incidences
  WHERE ubiqo_capture_id IS NULL AND visit_id IS NOT NULL;
  IF v_manual <> 0 THEN
    RAISE EXCEPTION '% incidencias sin folio Ubiqo quedaron con visita', v_manual;
  END IF;

  IF EXISTS (
    SELECT 1 FROM bbm_incidences WHERE client_id IS NULL AND visit_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'una incidencia sin cliente quedó con visita';
  END IF;
END
$$;

-- ── 8. Trigger de capturas: foto nueva → visita nueva; segunda foto reusa ───
DO $$
DECLARE
  v_first UUID;
  v_second UUID;
  v_visits INT;
  v_auditor TEXT;
BEGIN
  INSERT INTO bbm_ubiqo_captures
    (ubiqo_grupo, ubiqo_form_id, ubiqo_alias, photo_path, photo_captured_at, client_id)
  VALUES
    ('b0000000-0000-0000-0000-000000000006', '101', 'NUEVO AUDITOR', 'Capsulas/9.jpg',
     '2026-07-01 08:00:00+00', 'c0000000-0000-0000-0000-000000000001')
  RETURNING visit_id INTO v_first;

  IF v_first IS NULL THEN
    RAISE EXCEPTION 'el trigger no selló visit_id en una foto nueva';
  END IF;

  SELECT auditor INTO v_auditor FROM bbm_visits WHERE id = v_first;
  IF v_auditor <> 'NUEVO AUDITOR' THEN
    RAISE EXCEPTION 'la visita nueva tiene auditor = %', v_auditor;
  END IF;

  INSERT INTO bbm_ubiqo_captures
    (ubiqo_grupo, ubiqo_form_id, ubiqo_alias, photo_path, photo_captured_at, client_id)
  VALUES
    ('b0000000-0000-0000-0000-000000000006', '101', 'NUEVO AUDITOR', 'Capsulas/10.jpg',
     '2026-07-01 08:05:00+00', 'c0000000-0000-0000-0000-000000000001')
  RETURNING visit_id INTO v_second;

  IF v_second IS DISTINCT FROM v_first THEN
    RAISE EXCEPTION 'la segunda foto del mismo grupo cayó en otra visita';
  END IF;

  SELECT count(*) INTO v_visits FROM bbm_visits
  WHERE source_ref = 'b0000000-0000-0000-0000-000000000006';
  IF v_visits <> 1 THEN
    RAISE EXCEPTION 'el grupo G6 tiene % visitas', v_visits;
  END IF;
END
$$;

-- ── 9. Trigger: respeta un visit_id explícito y no inventa visita sin cliente ─
DO $$
DECLARE
  v_g1 UUID;
  v_stamped UUID;
  v_visits_before INT;
  v_visits_after INT;
  v_no_client UUID;
BEGIN
  SELECT id INTO v_g1 FROM bbm_visits
  WHERE source_ref = 'b0000000-0000-0000-0000-000000000001';

  SELECT count(*) INTO v_visits_before FROM bbm_visits;

  INSERT INTO bbm_ubiqo_captures
    (ubiqo_grupo, ubiqo_form_id, ubiqo_alias, photo_path, photo_captured_at, client_id, visit_id)
  VALUES
    ('b0000000-0000-0000-0000-000000000007', '101', 'OTRO', 'Capsulas/11.jpg',
     '2026-07-02 08:00:00+00', 'c0000000-0000-0000-0000-000000000001', v_g1)
  RETURNING visit_id INTO v_stamped;

  IF v_stamped IS DISTINCT FROM v_g1 THEN
    RAISE EXCEPTION 'el trigger pisó un visit_id explícito';
  END IF;

  INSERT INTO bbm_ubiqo_captures
    (ubiqo_grupo, ubiqo_form_id, ubiqo_alias, photo_path, photo_captured_at, client_id)
  VALUES
    ('b0000000-0000-0000-0000-000000000008', '101', 'SIN CLIENTE', 'Capsulas/12.jpg',
     '2026-07-02 09:00:00+00', NULL)
  RETURNING visit_id INTO v_no_client;

  IF v_no_client IS NOT NULL THEN
    RAISE EXCEPTION 'el trigger creó visita para una captura sin cliente';
  END IF;

  SELECT count(*) INTO v_visits_after FROM bbm_visits;
  IF v_visits_after <> v_visits_before THEN
    RAISE EXCEPTION 'se crearon % visitas de más al insertar con visit_id explícito o sin cliente',
      v_visits_after - v_visits_before;
  END IF;
END
$$;

-- ── 10. Trigger de incidencias: grupo nuevo, source_ref normalizado ─────────
DO $$
DECLARE
  v_visit bbm_visits;
BEGIN
  INSERT INTO bbm_incidences
    (planogram_id, ubiqo_capture_id, promoter_name, store_name, photo_captured_at,
     field_photo_paths, client_id)
  VALUES
    ('d0000000-0000-0000-0000-000000000001', '  B0000000-0000-0000-0000-0000000000AA  ',
     'RAMIREZ ANA', 'SORIANA CENTRO', '2026-07-03 10:00:00+00',
     ARRAY['https://cdn.test/Capsulas/13.jpg'], 'c0000000-0000-0000-0000-000000000001');

  SELECT v.* INTO v_visit FROM bbm_visits v
  WHERE v.source_ref = 'b0000000-0000-0000-0000-0000000000aa';

  IF v_visit.id IS NULL THEN
    RAISE EXCEPTION 'el trigger no creó la visita de la incidencia nueva';
  END IF;
  IF v_visit.auditor <> 'RAMIREZ ANA' THEN
    RAISE EXCEPTION 'visita nueva: auditor = %', v_visit.auditor;
  END IF;
  IF v_visit.visited_at <> '2026-07-03 10:00:00+00'::timestamptz THEN
    RAISE EXCEPTION 'visita nueva: visited_at = %', v_visit.visited_at;
  END IF;
END
$$;

-- ── 11. Una sola visita por (cliente, captura) ─────────────────────────────
DO $$
BEGIN
  BEGIN
    INSERT INTO bbm_visits (client_id, visited_at, source, source_ref)
    VALUES ('c0000000-0000-0000-0000-000000000001', now(), 'ubiqo',
            'b0000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'se permitió duplicar la visita de una captura';
  EXCEPTION
    WHEN unique_violation THEN NULL;  -- esperado
  END;
END
$$;

-- ── 12. La misma captura en dos clientes son dos visitas distintas ──────────
DO $$
DECLARE
  v_count INT;
BEGIN
  INSERT INTO bbm_ubiqo_captures
    (ubiqo_grupo, ubiqo_form_id, ubiqo_alias, photo_path, photo_captured_at, client_id)
  VALUES
    ('b0000000-0000-0000-0000-000000000001', '202', 'GALINDO RAMOS PATRICIA', 'Capsulas/14.jpg',
     '2026-06-01 15:00:00+00', 'c0000000-0000-0000-0000-000000000002');

  SELECT count(*) INTO v_count FROM bbm_visits
  WHERE source_ref = 'b0000000-0000-0000-0000-000000000001';
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'la misma captura en dos clientes generó % visitas (esperaba 2)', v_count;
  END IF;
END
$$;

DO $$
BEGIN
  RAISE NOTICE 'OK: migración 011 — backfill, triggers, tenencia e idempotencia';
END
$$;
