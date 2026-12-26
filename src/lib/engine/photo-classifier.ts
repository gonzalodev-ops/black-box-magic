/**
 * Engine v3 — Clasificador de zona de la foto
 *
 * Antes de juzgar, una llamada barata decide a cuál de las áreas del catálogo
 * pertenece la foto. Con eso el paso de decisión pregunta solo los criterios de
 * esa área, en vez de los 64: se quitan las fallas inventadas en zonas que la
 * foto no muestra sin pedirle al usuario que elija un tipo de foto.
 *
 * La clasificación es una sola pregunta de opción múltiple al mismo modelo de
 * decisiones (`typesafe/jev-1.16`), con la lista de áreas como opciones. El
 * modelo devuelve probabilidades por opción, así que la confianza sale gratis.
 * El estado que se manda es corto a propósito: nombres y una línea por área,
 * sin el catálogo de criterios.
 */

import { callDecisions } from '@/lib/engine/openrouter';
import type { EvaluationArea } from '@/types/engine';

export const CLASSIFIER_QUESTION_ID = 'zona';

/**
 * Segunda versión del clasificador: en vez de una sola pregunta con 10
 * opciones, una pregunta binaria por área en la misma llamada. El catálogo de
 * Multi Llantas no se reparte por zonas limpias —precios y POP viven en el piso
 * de venta, la pintura vive en el taller—, así que preguntar "¿de qué zona es?"
 * obliga a elegir una y pierde las áreas que también aplican. Con una pregunta
 * por área el modelo puede marcar varias, que es lo que el paso de decisión
 * necesita.
 */

export interface ClassifiedArea {
  areaId: string;
  confidence: number;
  probabilities: Record<string, number>;
  usage: { input: number; output: number; total: number; costUsd?: number };
  processingTimeMs: number;
}

export interface ClassifyOptions {
  apiKey: string;
  model: string;
  areas: EvaluationArea[];
  timeoutMs?: number;
}

/** Estado corto: una línea por área, sin criterios. */
export function buildClassifierState(areas: EvaluationArea[]): string {
  const lines = [
    'Vas a decidir de qué zona de un punto de venta de llantas es esta foto.',
    '',
    'Zonas posibles:',
  ];
  areas.forEach((area, index) => {
    lines.push(`${index + 1}. ${area.id} — ${area.name}: ${area.description}`);
  });
  lines.push(
    '',
    'Elige la zona que la foto muestra. Si la foto muestra más de una, elige la que ocupa la mayor parte del cuadro.',
  );
  return lines.join('\n');
}

export function buildClassifierQuestion(areas: EvaluationArea[]) {
  const criteria: Record<string, string> = {};
  for (const area of areas) {
    criteria[area.id] = `La foto es de ${area.name.toLowerCase()}: ${area.description}`;
  }
  return {
    id: CLASSIFIER_QUESTION_ID,
    instructions: '¿De qué zona del punto de venta es esta foto?',
    criteria,
  };
}

export async function classifyPhotoArea(
  imageDataUrl: string,
  options: ClassifyOptions,
): Promise<ClassifiedArea> {
  const startedAt = Date.now();
  const result = await callDecisions({
    apiKey: options.apiKey,
    model: options.model,
    state: [buildClassifierState(options.areas), { type: 'image_url', image_url: { url: imageDataUrl } }],
    questions: [buildClassifierQuestion(options.areas)],
    timeoutMs: options.timeoutMs ?? 20000,
  });

  const answer = result.answers[0];
  const probabilities = answer?.probabilities ?? {};
  let areaId = answer?.choice ?? '';
  let confidence = answer?.confidence ?? 0;

  if (!probabilities[areaId]) {
    // Si el modelo no devolvió probabilidades, se usa la confianza declarada.
    confidence = confidence || 0;
  } else {
    confidence = probabilities[areaId];
  }

  if (!areaId || !options.areas.some((area) => area.id === areaId)) {
    // Respuesta fuera de catálogo: cae a la primera área por confianza.
    const best = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0];
    areaId = best?.[0] ?? options.areas[0].id;
    confidence = best?.[1] ?? 0;
  }

  return {
    areaId,
    confidence,
    probabilities,
    usage: result.usage,
    processingTimeMs: Date.now() - startedAt,
  };
}

export interface ClassifiedAreas {
  /** Áreas que la foto muestra, en orden de confianza. */
  areaIds: string[];
  probabilities: Record<string, number>;
  usage: { input: number; output: number; total: number; costUsd?: number };
  processingTimeMs: number;
}

export interface ClassifyManyOptions extends ClassifyOptions {
  /** Probabilidad mínima para incluir un área. Default 0.5. */
  umbral?: number;
}

const SI_NO = {
  si: 'La foto muestra esa zona del punto de venta.',
  no: 'La foto no muestra esa zona, o no alcanza para juzgarla.',
};

export async function classifyPhotoAreas(
  imageDataUrl: string,
  options: ClassifyManyOptions,
): Promise<ClassifiedAreas> {
  const startedAt = Date.now();
  const umbral = options.umbral ?? 0.5;

  const result = await callDecisions({
    apiKey: options.apiKey,
    model: options.model,
    state: [buildClassifierState(options.areas), { type: 'image_url', image_url: { url: imageDataUrl } }],
    questions: options.areas.map((area) => ({
      id: area.id,
      instructions: `¿Esta foto muestra ${area.name.toLowerCase()}? ${area.description}`,
      criteria: SI_NO,
    })),
    timeoutMs: options.timeoutMs ?? 20000,
  });

  const probabilities: Record<string, number> = {};
  for (const answer of result.answers) {
    const p = answer.probabilities?.['si'];
    probabilities[answer.questionId] = typeof p === 'number' ? p : answer.choice === 'si' ? 1 : 0;
  }

  const areaIds = Object.entries(probabilities)
    .filter(([, p]) => p >= umbral)
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);

  // Nunca se queda sin áreas: si ninguna pasa el umbral, se juzga la más
  // probable, y si tampoco hay, el motor juzga todo (lo decide el llamador).
  if (areaIds.length === 0) {
    const best = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0];
    if (best) areaIds.push(best[0]);
  }

  return {
    areaIds,
    probabilities,
    usage: result.usage,
    processingTimeMs: Date.now() - startedAt,
  };
}
