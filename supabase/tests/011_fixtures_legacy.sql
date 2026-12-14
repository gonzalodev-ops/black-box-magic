-- ============================================================================
-- 011_fixtures_legacy.sql
-- Datos con la forma que tienen HOY las tablas (antes de la migración 011),
-- para probar el backfill. Se carga entre las migraciones 001-010 y la 011.
-- Ver supabase/tests/run-011.sh
-- ============================================================================

-- Cuenta reseller + dos clientes
INSERT INTO bbm_accounts (id, type, name) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'reseller', 'Ubiqo');

INSERT INTO bbm_clients (id, account_id, client_key, name) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'fotl', 'Fruit of the Loom'),
  ('c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'otro', 'Otro Cliente');

-- Planograma del cliente (client_key legacy, client_id de tenencia)
INSERT INTO bbm_planograms (id, client_key, name, storage_path, mime_type, client_id) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'fotl_caballeros', 'FOTL Caballeros',
   'planograms/fotl-caballeros.png', 'image/png', 'c0000000-0000-0000-0000-000000000001');

-- ── Capturas Ubiqo (una fila por foto) ──────────────────────────────────────
-- G1: dos fotos de la misma captura (mismo grupo, mismo auditor)
INSERT INTO bbm_ubiqo_captures
  (ubiqo_grupo, ubiqo_form_id, ubiqo_alias, ubiqo_username, photo_path,
   photo_captured_at, client_id)
VALUES
  ('b0000000-0000-0000-0000-000000000001', '101', 'GALINDO RAMOS PATRICIA', 'admin.metrica',
   'Capsulas/1.jpg', '2026-06-01 15:00:00+00', 'c0000000-0000-0000-0000-000000000001'),
  ('b0000000-0000-0000-0000-000000000001', '101', 'GALINDO RAMOS PATRICIA', 'admin.metrica',
   'Capsulas/2.jpg', '2026-06-01 15:02:00+00', 'c0000000-0000-0000-0000-000000000001'),
-- G2: otra captura, otro auditor
  ('b0000000-0000-0000-0000-000000000002', '101', 'PEREZ LOPEZ JUAN', 'admin.metrica',
   'Capsulas/3.jpg', '2026-06-02 10:00:00+00', 'c0000000-0000-0000-0000-000000000001'),
-- G3: tenant sin resolver (client_id NULL) — no debe generar visita
  ('b0000000-0000-0000-0000-000000000003', '101', 'GALINDO RAMOS PATRICIA', 'admin.metrica',
   'Capsulas/4.jpg', '2026-06-03 11:00:00+00', NULL),
-- G4: sin fecha de foto — la visita cae a created_at
  ('b0000000-0000-0000-0000-000000000004', '101', 'SOTO MARIA', 'admin.metrica',
   'Capsulas/5.jpg', NULL, 'c0000000-0000-0000-0000-000000000001');

UPDATE bbm_ubiqo_captures
SET created_at = '2026-06-04 09:00:00+00'
WHERE ubiqo_grupo = 'b0000000-0000-0000-0000-000000000004';

-- ── Incidencias (una fila por captura comparada contra planograma) ──────────
INSERT INTO bbm_incidences
  (planogram_id, ubiqo_capture_id, promoter_name, store_name, photo_captured_at,
   field_photo_paths, client_id)
VALUES
-- I1: mismo grupo que las capturas G1, con el bug actual (store_name = promotor)
  ('d0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
   'GALINDO RAMOS PATRICIA', 'GALINDO RAMOS PATRICIA', '2026-06-01 15:00:00+00',
   ARRAY['https://cdn.test/Capsulas/1.jpg'], 'c0000000-0000-0000-0000-000000000001'),
-- I2: grupo sin fotos en bbm_ubiqo_captures, con texto de tienda real
  ('d0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000005',
   'SOTO MARIA', 'SORIANA CENTRO', '2026-06-05 12:00:00+00',
   ARRAY['https://cdn.test/Capsulas/6.jpg'], 'c0000000-0000-0000-0000-000000000001'),
-- I3: carga manual sin folio Ubiqo (no tiene visita)
  ('d0000000-0000-0000-0000-000000000001', NULL, NULL, 'WALMART NORTE', NULL,
   ARRAY['https://cdn.test/manual/7.jpg'], 'c0000000-0000-0000-0000-000000000001'),
-- I4: sin cliente (tenant sin resolver)
  ('d0000000-0000-0000-0000-000000000001', NULL, NULL, 'TIENDA SIN CLIENTE', NULL,
   ARRAY['https://cdn.test/manual/8.jpg'], NULL);
