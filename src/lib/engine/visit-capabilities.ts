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
import { MVP_TOMAS, MULTILLANTAS_MVP_CONFIG } from '@/lib/engine/mvp/multillantas-mvp-config';

/** Tope de fotos por visita, compartido por la página y el endpoint. */
export const MAX_VISIT_PHOTOS = 24;

export interface VisitCapabilities {
  /** `true` cuando la página puede mandar varias fotos en una sola evaluación. */
  visit: boolean;
  maxPhotos: number;
  engine: 'single' | 'two-pass';
  /**
   * Tomas del recorrido, en el orden del protocolo. El promotor elige una por
   * foto; el motor juzga cada criterio solo contra su toma. `detail` es lo que
   * la página le muestra para que no tenga que adivinar cuál es la 7.
   */
  tomas: Array<{ id: string; label: string; detail: string; criteria: string[] }>;
}

export function visitCapabilities(env: NodeJS.ProcessEnv = process.env): VisitCapabilities {
  const engine = resolveEngineMode(env);
  return {
    visit: engine === 'two-pass',
    maxPhotos: MAX_VISIT_PHOTOS,
    engine,
    tomas: MVP_TOMAS.map((toma) => ({
      id: toma.id,
      label: toma.label,
      detail: toma.detail,
      // Nombres de los criterios que cubre, para que el promotor vea qué se
      // juzga con esa toma antes de evaluar.
      criteria: toma.criteria.map(
        (criterionId) =>
          MULTILLANTAS_MVP_CONFIG.evaluationAreas
            .flatMap((area) => area.criteria)
            .find((criterion) => criterion.id === criterionId)?.name ?? criterionId,
      ),
    })),
  };
}
