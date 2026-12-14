/**
 * Sucursal (punto de venta) y visita — tipos de fila.
 *
 * Modelo y decisiones: docs/stores-visits.md
 * Esquema: supabase/migrations/011_create_bbm_stores_and_visits.sql
 */

/** Origen de una visita. Agregar un valor requiere migración (CHECK en la tabla). */
export type VisitSource = 'ubiqo' | 'manual';

/** Fila de `bbm_stores`: una sucursal de un cliente. */
export interface StoreRecord {
  id: string;
  client_id: string;
  code: string | null;
  name: string;
  /** lower(btrim(name)) — clave de dedupe por cliente. */
  name_key: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

/** Fila de `bbm_visits`: una captura de campo en una sucursal, con fecha y auditor. */
export interface VisitRecord {
  id: string;
  client_id: string;
  /** NULL mientras la visita no tenga sucursal asignada. */
  store_id: string | null;
  visited_at: string;
  /** Quién auditó (en Ubiqo, el alias del promotor). */
  auditor: string | null;
  source: VisitSource;
  /** Identificador de origen normalizado; en Ubiqo es el UUID de la captura. */
  source_ref: string | null;
  created_at: string;
}

/**
 * Datos mínimos para resolver (o crear) la visita de una captura.
 * Es lo que consume `bbm_ensure_visit` en la base.
 */
export interface VisitIdentity {
  client_id: string;
  source_ref: string;
  visited_at: string | null;
  auditor: string | null;
}
