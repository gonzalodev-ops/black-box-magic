/**
 * Identidad de sucursal y visita.
 *
 * Estas reglas son las mismas que aplica la migración
 * 011_create_bbm_stores_and_visits.sql (índices únicos y backfill):
 * normalización = lower(btrim(texto)). Si cambia una, cambia la otra.
 */

import type { VisitIdentity } from '@/types/visits';

/** Texto de tienda normalizado, o null si no queda nada. */
export function normalizeStoreName(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed === '' ? null : trimmed;
}

/** Referencia de origen normalizada (UUID de captura Ubiqo), o null. */
export function normalizeSourceRef(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed === '' ? null : trimmed;
}

/**
 * Nombre de sucursal que se puede dar de alta a partir de una incidencia.
 *
 * Devuelve null cuando el texto de tienda es en realidad el nombre del
 * promotor: hoy `bbm_incidences.store_name` se llena con `captura.alias`
 * (ver src/lib/pipeline/planogram.ts y src/app/api/planogram/webhook/route.ts),
 * y `alias` es el nombre del promotor en el API de Ubiqo. Dar de alta esas
 * filas como sucursales crearía una sucursal fantasma por promotor, así que
 * el backfill las ignora hasta que el dato de tienda sea real.
 */
export function storeNameFromIncidence(row: {
  store_name: string | null | undefined;
  promoter_name: string | null | undefined;
}): string | null {
  const store = normalizeStoreName(row.store_name);
  if (store === null) return null;

  const promoter = normalizeStoreName(row.promoter_name);
  if (promoter !== null && promoter === store) return null;

  return store;
}

/**
 * Visita que corresponde a una foto de captura Ubiqo.
 *
 * Una captura (ubiqo_grupo) es una visita: mismo auditor, misma sucursal,
 * misma fecha. Devuelve null cuando falta cliente o grupo, porque sin ellos
 * no hay visita que crear.
 */
export function visitIdentityFromCapture(row: {
  client_id: string | null | undefined;
  ubiqo_grupo: string | null | undefined;
  ubiqo_alias?: string | null;
  photo_captured_at?: string | null;
  created_at?: string | null;
}): VisitIdentity | null {
  const clientId = row.client_id ?? null;
  const sourceRef = normalizeSourceRef(row.ubiqo_grupo);
  if (!clientId || !sourceRef) return null;

  const auditor = typeof row.ubiqo_alias === 'string' && row.ubiqo_alias.trim() !== ''
    ? row.ubiqo_alias.trim()
    : null;

  return {
    client_id: clientId,
    source_ref: sourceRef,
    visited_at: row.photo_captured_at ?? row.created_at ?? null,
    auditor,
  };
}
