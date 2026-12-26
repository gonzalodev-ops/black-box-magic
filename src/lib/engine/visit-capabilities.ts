/**
 * Engine v3 — ¿Esta instalación puede evaluar una visita con varias fotos?
 *
 * La página del MVP necesita saberlo antes de dibujar la pantalla: con el
 * motor en dos pasadas se pueden mandar hasta cinco fotos y recibir un solo
 * resultado; sin él, la página se queda como está hoy, una foto a la vez.
 *
 * La respuesta sale de las mismas variables que ya encienden el motor
 * (`BBM_ENGINE_MODE=two-pass` + `OPENROUTER_API_KEY`), así que hay un solo
 * interruptor para las dos cosas: si el motor nuevo no está configurado, ni
 * `/api/mvp/analyze` ni `/api/mvp/analyze-visit` lo usan.
 */

import { resolveEngineMode } from '@/lib/engine/analyzer';

/** Tope de fotos por visita, compartido por la página y el endpoint. */
export const MAX_VISIT_PHOTOS = 12;

export interface VisitCapabilities {
  /** `true` cuando la página puede mandar varias fotos en una sola evaluación. */
  visit: boolean;
  maxPhotos: number;
  engine: 'single' | 'two-pass';
}

export function visitCapabilities(env: NodeJS.ProcessEnv = process.env): VisitCapabilities {
  const engine = resolveEngineMode(env);
  return {
    visit: engine === 'two-pass',
    maxPhotos: MAX_VISIT_PHOTOS,
    engine,
  };
}
