/**
 * Engine v3 — Agregación de una visita con varias fotos
 *
 * Una visita del promotor trae varias fotos del mismo punto de venta. Cada
 * foto se juzga por separado con el motor en dos pasadas y los veredictos se
 * juntan criterio por criterio:
 *
 * - si alguna foto dice `no_cumple`, manda (la falla está a la vista en alguna
 *   toma, y una toma es evidencia suficiente);
 * - si ninguna dice `no_cumple` y alguna dice `cumple`, es `cumple`;
 * - solo queda `no_se_ve` cuando ninguna foto muestra el criterio.
 *
 * El puntaje se calcula una sola vez, sobre el resultado agregado, con las
 * mismas reglas de `scoreArea` / `calculateGlobalScore`: no cambia ni el
 * modelo, ni los pesos, ni el umbral de cobertura.
 */

import { calculateGlobalScore, runSinglePass, scoreArea } from '@/lib/engine/analyzer';
import { runTwoPass, type TwoPassResult } from '@/lib/engine/two-pass';
import { selectAreasForPhotoType } from '@/lib/engine/photo-type';
import type {
  ClientConfig,
  CriterionStatus,
  EngineV3Result,
  RawLLMCriterionResult,
  RawLLMResponse,
} from '@/types/engine';

export interface VisitPhoto {
  imageBase64: string;
  mimeType: string;
  photoType?: string | null;
}

export interface VisitAnalysis {
  /** Resultado por foto, en el orden en que llegaron. */
  photos: TwoPassResult[];
  /** Veredictos agregados de la visita. */
  rawResponse: RawLLMResponse;
  /** Puntaje calculado una sola vez sobre lo agregado. */
  result: EngineV3Result;
  /**
   * Criterios que una foto no alcanzó a ver y otra sí: lo que aportó mandar
   * varias tomas. Se cuenta una vez por criterio, no una vez por foto.
   */
  recovered: { criteria: number; byArea: Record<string, number> };
  /** Fotos que se juzgaron con el motor de una pasada porque el de dos falló. */
  fallbackPhotos: number;
  tokens: { input: number; output: number; total: number };
  costUsd: number;
  processingTimeMs: number;
}

export interface VisitOptions {
  /** Llave de OpenRouter: es la que usan las dos pasadas. */
  openrouterApiKey: string;
  /** Llave de Gemini: solo se usa si las dos pasadas fallan en una foto. */
  geminiApiKey?: string;
  decisionModel?: string;
  describeModel?: string;
  timeoutMs?: number;
}

const STATUS_TO_VALUE: Record<CriterionStatus, boolean | null> = {
  pass: true,
  fail: false,
  not_visible: null,
};

/** Junta los veredictos de varias fotos en uno solo, criterio por criterio. */
export function aggregateRawResponses(responses: RawLLMResponse[]): RawLLMResponse {
  if (responses.length === 0) return { areas: [], summary: 'Visita sin fotos.' };
  if (responses.length === 1) return responses[0];

  const areaIds: string[] = [];
  const byArea = new Map<string, Map<string, RawLLMCriterionResult>>();

  for (const response of responses) {
    for (const area of response.areas) {
      if (!byArea.has(area.areaId)) {
        byArea.set(area.areaId, new Map());
        areaIds.push(area.areaId);
      }
      const criteria = byArea.get(area.areaId)!;
      for (const result of area.criteria) {
        const previous = criteria.get(result.criterionId);
        if (!previous) {
          criteria.set(result.criterionId, { ...result });
          continue;
        }
        const statusPrev = previous.status ?? 'not_visible';
        const statusNext = result.status ?? 'not_visible';
        // Una falla manda; si no hay falla, un cumplimiento manda.
        if (statusPrev === 'fail') continue;
        if (statusNext === 'fail') {
          criteria.set(result.criterionId, { ...result });
          continue;
        }
        if (statusPrev === 'pass') continue;
        if (statusNext === 'pass') {
          criteria.set(result.criterionId, { ...result });
        }
      }
    }
  }

  const areas = areaIds.map((areaId) => ({
    areaId,
    criteria: Array.from(byArea.get(areaId)!.values()).map((result) => ({
      ...result,
      rawValue: STATUS_TO_VALUE[result.status ?? 'not_visible'],
    })),
  }));

  const counts = { pass: 0, fail: 0, not_visible: 0 };
  for (const area of areas) for (const c of area.criteria) counts[c.status ?? 'not_visible'] += 1;
  const total = areas.reduce((sum, area) => sum + area.criteria.length, 0);

  return {
    photoType: responses.find((r) => r.photoType)?.photoType,
    areas,
    summary: `Visita de ${responses.length} fotos: ${total} criterios, ${counts.pass} cumplen, ${counts.fail} no cumplen y ${counts.not_visible} no se ven en ninguna foto.`,
  };
}

/**
 * Juzga una foto con las dos pasadas y, si el modelo de decisión falla, con el
 * motor de una pasada. Una visita con cuatro fotos buenas no se pierde porque
 * la quinta no pudo juzgarse.
 */
async function judgePhoto(
  photo: VisitPhoto,
  config: ClientConfig,
  options: VisitOptions,
): Promise<TwoPassResult> {
  try {
    return await runTwoPass(photo.imageBase64, photo.mimeType, config, {
      apiKey: options.openrouterApiKey,
      decisionModel: options.decisionModel,
      describeModel: options.describeModel,
      photoType: photo.photoType ?? null,
      timeoutMs: options.timeoutMs,
    });
  } catch (error) {
    if (!options.geminiApiKey) throw error;
    console.error(
      'Two-pass visit photo failed, falling back to single pass:',
      error instanceof Error ? error.message : String(error),
    );
    const single = await runSinglePass(
      photo.imageBase64,
      photo.mimeType,
      config,
      options.geminiApiKey,
      {
        photoType: photo.photoType ?? undefined,
        // 64 criterios en un pase: sin este tope el JSON se corta a media respuesta.
        maxOutputTokens: 16384,
        timeoutMs: options.timeoutMs,
      },
    );
    return {
      rawResponse: single.rawResponse,
      model: single.model,
      tokens: single.tokens,
      processingTimeMs: single.processing_time_ms,
      costUsd: 0,
      decisionModel: 'single-pass',
      describeModel: single.model,
      fallback: true,
    };
  }
}

export async function analyzeVisit(
  photos: VisitPhoto[],
  config: ClientConfig,
  options: VisitOptions,
): Promise<VisitAnalysis> {
  const startedAt = Date.now();
  const results: TwoPassResult[] = [];
  for (const photo of photos) {
    results.push(await judgePhoto(photo, config, options));
  }

  const rawResponse = aggregateRawResponses(results.map((r) => r.rawResponse));

  // Las áreas que se puntúan son las que la visita trajo, con el mismo filtro
  // por tipo de foto que usa el motor de una sola foto.
  const selection = selectAreasForPhotoType(
    config.evaluationAreas,
    photos.find((p) => p.photoType)?.photoType ?? null,
  );

  const areaResults = selection.areas.map((area) => {
    const rawArea = rawResponse.areas.find((a) => a.areaId === area.id);
    const { areaResult } = scoreArea(area, rawArea?.criteria ?? [], config.passingScore ?? 70, {
      minCoverage: config.minCoverage,
    });
    return areaResult;
  });

  const { globalScore, passed, outcome, coverage, rubricCoverage, retakeRequired, retakeReasons } =
    calculateGlobalScore(areaResults, config);

  // Un criterio cuenta como recuperado cuando al menos una foto no lo veía y
  // la visita sí lo resolvió. Se cuenta una vez por criterio: antes se sumaba
  // una vez por cada foto que no lo veía, y el número salía inflado.
  const recoveredKeys = new Set<string>();
  const byArea: Record<string, number> = {};
  for (const response of results) {
    for (const area of response.rawResponse.areas) {
      for (const criterion of area.criteria) {
        if ((criterion.status ?? 'not_visible') !== 'not_visible') continue;
        const aggregated = rawResponse.areas
          .find((a) => a.areaId === area.areaId)
          ?.criteria.find((c) => c.criterionId === criterion.criterionId);
        if (!aggregated || (aggregated.status ?? 'not_visible') === 'not_visible') continue;
        const key = `${area.areaId}:${criterion.criterionId}`;
        if (recoveredKeys.has(key)) continue;
        recoveredKeys.add(key);
        byArea[area.areaId] = (byArea[area.areaId] ?? 0) + 1;
      }
    }
  }

  const result: EngineV3Result = {
    areas: areaResults,
    globalScore,
    passed,
    outcome,
    coverage,
    rubricCoverage,
    retakeRequired,
    retakeReasons,
    globalScoringMethod: config.globalScoringMethod,
    escalations: [],
    summary: rawResponse.summary,
    photoType: rawResponse.photoType,
    configId: config.clientId,
    configVersion: config.version,
    engine: 'engine-v3',
  };

  return {
    photos: results,
    rawResponse,
    result,
    recovered: { criteria: recoveredKeys.size, byArea },
    fallbackPhotos: results.filter((r) => r.fallback).length,
    tokens: {
      input: results.reduce((s, r) => s + r.tokens.input, 0),
      output: results.reduce((s, r) => s + r.tokens.output, 0),
      total: results.reduce((s, r) => s + r.tokens.total, 0),
    },
    costUsd: results.reduce((s, r) => s + r.costUsd, 0),
    processingTimeMs: Date.now() - startedAt,
  };
}
