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
import { DEFAULT_DESCRIBE_MODEL, runTwoPass, type TwoPassResult } from '@/lib/engine/two-pass';
import {
  buildTomaIndex,
  classifyPhotoToma,
  configForToma,
  configForTomas,
  matchTomaLabel,
  tomaDisplayName,
  tomaLabelOf,
} from '@/lib/engine/visit-routing';
import { MVP_TOMAS } from '@/lib/engine/mvp/multillantas-mvp-config';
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
  /** Toma del recorrido que el promotor eligió para esta foto. */
  toma?: string | null;
  /** Nombre del archivo tal como lo mandó la página (opcional). */
  name?: string | null;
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
  /** Ruteo por toma: qué toma se reconoció en cada foto y qué tomas faltaron. */
  routing: VisitRoutingReport;
  /** Detalle por foto: qué foto produjo cada veredicto. */
  photoDetail: VisitPhotoDetail;
  tokens: { input: number; output: number; total: number };
  costUsd: number;
  processingTimeMs: number;
}

/**
 * Detalle por foto: qué foto produjo cada veredicto de la visita.
 *
 * Es un campo aparte del resultado: la página no lo usa y su forma no cambia.
 * Sirve para defender un veredicto con su imagen y para armar documentos con
 * la foto correcta al lado. `photoIndex` es 1-based y sigue el orden en que
 * llegaron las fotos; es `null` cuando el criterio quedó sin veredicto.
 */
export interface VisitPhotoDetail {
  /** Una entrada por foto, en el orden en que llegó. */
  photos: Array<{
    /** 1-based, el mismo número que usa `verdicts[].photoIndex`. */
    index: number;
    /** Nombre del archivo tal como lo mandó la página, si lo mandó. */
    name: string | null;
    /** Toma del recorrido asignada a esa foto. */
    toma: string | null;
    /** `true` cuando esa foto se juzgó con el motor de una pasada. */
    fallback: boolean;
    /** Hechos concretos que el inventario reconoció en la foto (null si falló). */
    inventory: string[] | null;
  }>;
  /** Un renglón por criterio de la visita, con la foto que lo decidió. */
  verdicts: Array<{
    areaId: string;
    criterionId: string;
    status: CriterionStatus;
    photoIndex: number | null;
  }>;
}

/**
 * Con la misma regla de la agregación (una falla manda; si no, un
 * cumplimiento), devuelve qué foto produjo el veredicto de cada criterio.
 * `null` cuando ninguna foto lo vio.
 */
export function attributeVerdicts(
  responses: RawLLMResponse[],
): Array<{ areaId: string; criterionId: string; status: CriterionStatus; photoIndex: number | null }> {
  const order: string[] = [];
  const rows = new Map<string, { areaId: string; criterionId: string; status: CriterionStatus; photoIndex: number | null }>();

  responses.forEach((response, position) => {
    for (const area of response.areas) {
      for (const criterion of area.criteria) {
        const status = criterion.status ?? 'not_visible';
        const key = `${area.areaId}:${criterion.criterionId}`;
        const previous = rows.get(key);
        if (!previous) {
          order.push(key);
          rows.set(key, {
            areaId: area.areaId,
            criterionId: criterion.criterionId,
            status,
            photoIndex: status === 'not_visible' ? null : position + 1,
          });
          continue;
        }
        if (previous.status === 'fail') continue;
        if (status === 'fail') {
          rows.set(key, {
            areaId: area.areaId,
            criterionId: criterion.criterionId,
            status,
            photoIndex: position + 1,
          });
          continue;
        }
        if (previous.status === 'pass') continue;
        if (status === 'pass') {
          rows.set(key, {
            areaId: area.areaId,
            criterionId: criterion.criterionId,
            status,
            photoIndex: position + 1,
          });
        }
      }
    }
  });

  return order.map((key) => rows.get(key)!);
}

/** Lo que se reconoció de cada foto y lo que la visita no trajo. */
export interface VisitRoutingReport {
  /** `true` cuando la visita se ruteó por toma. */
  enabled: boolean;
  /** Toma reconocida en cada foto, en el orden en que llegaron. */
  byPhoto: Array<string | null>;
  /** Tomas del catálogo que ninguna foto cubrió. */
  missingTomas: string[];
  /** Criterios que quedaron sin veredicto porque falta su toma. */
  criteriaMissingToma: number;
  /** Criterios del catálogo en total. */
  totalCriteria: number;
  /** Criterios sobre los que se calculó el puntaje (los que la visita cubrió). */
  coveredCriteria: number;
  /** Criterios de lo cubierto que recibieron veredicto. */
  judgedCriteria: number;
}

export interface VisitOptions {
  /** Llave de OpenRouter: es la que usan las dos pasadas. */
  openrouterApiKey: string;
  /** Llave de Gemini: solo se usa si las dos pasadas fallan en una foto. */
  geminiApiKey?: string;
  decisionModel?: string;
  describeModel?: string;
  timeoutMs?: number;
  /** Ruteo por toma del recorrido. Default: `BBM_VISIT_ROUTING` o encendido. */
  routing?: boolean;
}

/** El ruteo por toma está encendido salvo que se apague con `BBM_VISIT_ROUTING=off`. */
export function resolveVisitRouting(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.BBM_VISIT_ROUTING ?? '').trim().toLowerCase() !== 'off';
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
  const judged = counts.pass + counts.fail;

  return {
    photoType: responses.find((r) => r.photoType)?.photoType,
    areas,
    summary: `Visita de ${responses.length} fotos: ${judged} de ${total} criterios juzgados (${counts.pass} cumplen, ${counts.fail} no cumplen) y ${counts.not_visible} sin veredicto.`,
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
  const display = new Map(MVP_TOMAS.map((toma) => [toma.id, toma.label]));
  const index = buildTomaIndex(config.evaluationAreas, display);
  const routingEnabled = index.usable && (options.routing ?? resolveVisitRouting());
  const routingCost = { usd: 0, tokens: { input: 0, output: 0, total: 0 } };
  const tomaByPhoto: Array<string | null> = [];

  // 1. Ruteo: qué toma del recorrido es cada foto. Una llamada de visión por
  // foto; si falla, esa foto se juzga con el catálogo completo, como antes.
  for (const photo of photos) {
    if (!routingEnabled) {
      tomaByPhoto.push(null);
      continue;
    }
    // 1.a La toma que eligió el promotor manda: no se adivina nada.
    const chosen = matchTomaLabel(index.labels, photo.toma ?? null, index.display);
    if (chosen) {
      tomaByPhoto.push(chosen);
      continue;
    }
    // 1.b Sin toma elegida, se clasifica (sugerencia). Si falla, catálogo completo.
    try {
      const classified = await classifyPhotoToma(photo.imageBase64, photo.mimeType, index.labels, {
        apiKey: options.openrouterApiKey,
        model: options.describeModel ?? DEFAULT_DESCRIBE_MODEL,
        timeoutMs: 20000,
      });
      tomaByPhoto.push(classified.label);
      routingCost.usd += classified.costUsd;
      routingCost.tokens.input += classified.tokens.input;
      routingCost.tokens.output += classified.tokens.output;
      routingCost.tokens.total += classified.tokens.total;
    } catch (error) {
      console.error(
        'Toma classification failed, judging the photo with the full catalog:',
        error instanceof Error ? error.message : String(error),
      );
      tomaByPhoto.push(null);
    }
  }

  // 2. Cada foto se juzga solo contra los criterios de su toma.
  for (let i = 0; i < photos.length; i += 1) {
    const photoConfig = routingEnabled ? configForToma(config, tomaByPhoto[i]) : config;
    results.push(await judgePhoto(photos[i], photoConfig, options));
  }

  const rawResponse = aggregateRawResponses(results.map((r) => r.rawResponse));

  // Las áreas que se puntúan son las que la visita cubrió, con el mismo filtro
  // por tipo de foto que usa el motor de una sola foto. Se califica sobre lo
  // que la visita trajo: una toma que no llegó no es una falla del criterio, es
  // una toma que falta, y no debe arrastrar el puntaje a cero.
  const seenTomas = new Set(tomaByPhoto.filter((label): label is string => Boolean(label)));
  const judgedTomas = new Set<string>();
  for (const area of rawResponse.areas) {
    for (const criterion of area.criteria) {
      if ((criterion.status ?? 'not_visible') === 'not_visible') continue;
      const label = index.byCriterion.get(criterion.criterionId);
      if (label) judgedTomas.add(label);
    }
  }
  const coveredLabels = new Set<string>(Array.from(seenTomas).concat(Array.from(judgedTomas)));
  const scoringConfig =
    routingEnabled && coveredLabels.size > 0 ? configForTomas(config, coveredLabels) : config;
  const selection = selectAreasForPhotoType(
    scoringConfig.evaluationAreas,
    photos.find((p) => p.photoType)?.photoType ?? null,
  );

  const areaResults = selection.areas.map((area) => {
    const rawArea = rawResponse.areas.find((a) => a.areaId === area.id);
    const { areaResult } = scoreArea(area, rawArea?.criteria ?? [], scoringConfig.passingScore ?? 70, {
      minCoverage: scoringConfig.minCoverage,
    });
    return areaResult;
  });

  const { globalScore, passed, outcome, coverage, rubricCoverage, retakeRequired, retakeReasons } =
    calculateGlobalScore(areaResults, scoringConfig);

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

  // Lo que el ruteo aportó: tomas reconocidas, tomas que la visita no trajo y
  // cuántos criterios se quedan sin veredicto justo por eso.
  const missingTomas = routingEnabled ? index.labels.filter((label) => !seenTomas.has(label)) : [];
  const criteriaMissingToma = missingTomas.reduce(
    (sum, label) => sum + (index.byToma.get(label)?.length ?? 0),
    0,
  );
  const routing: VisitRoutingReport = {
    enabled: routingEnabled,
    byPhoto: tomaByPhoto,
    missingTomas,
    criteriaMissingToma,
    totalCriteria: config.evaluationAreas.reduce((sum, area) => sum + area.criteria.length, 0),
    coveredCriteria: scoringConfig.evaluationAreas.reduce((sum, area) => sum + area.criteria.length, 0),
    judgedCriteria: rawResponse.areas.reduce(
      (sum, area) => sum + area.criteria.filter((c) => (c.status ?? 'not_visible') !== 'not_visible').length,
      0,
    ),
  };

  const finalRetakeReasons = [...retakeReasons];
  if (routingEnabled && missingTomas.length > 0) {
    const names = missingTomas.map((id) => tomaDisplayName(index, id));
    const shown = names.slice(0, 5).join(', ');
    const rest = names.length > 5 ? ` y ${names.length - 5} más` : '';
    finalRetakeReasons.push(
      `Faltan ${missingTomas.length} tomas del recorrido: ${shown}${rest}. Con ellas se juzgarían ${criteriaMissingToma} criterio${criteriaMissingToma === 1 ? '' : 's'} más.`,
    );
  }

  const judgedCount = rawResponse.areas.reduce(
    (sum, area) => sum + area.criteria.filter((c) => (c.status ?? 'not_visible') !== 'not_visible').length,
    0,
  );
  const passCount = rawResponse.areas.reduce(
    (sum, area) => sum + area.criteria.filter((c) => c.status === 'pass').length,
    0,
  );
  const failCount = rawResponse.areas.reduce(
    (sum, area) => sum + area.criteria.filter((c) => c.status === 'fail').length,
    0,
  );
  const summary = routingEnabled
    ? `Visita de ${photos.length} fotos: ${judgedCount} de ${routing.coveredCriteria} criterios en juego juzgados (de los ${routing.totalCriteria} del catálogo): ${passCount} cumplen, ${failCount} no cumplen.`
    : rawResponse.summary;

  const result: EngineV3Result = {
    areas: areaResults,
    globalScore,
    passed,
    outcome,
    coverage,
    rubricCoverage,
    retakeRequired,
    retakeReasons: finalRetakeReasons,
    globalScoringMethod: config.globalScoringMethod,
    escalations: [],
    summary,
    photoType: rawResponse.photoType,
    configId: config.clientId,
    configVersion: config.version,
    engine: 'engine-v3',
  };

  const photoDetail: VisitPhotoDetail = {
    photos: photos.map((photo, position) => ({
      index: position + 1,
      name: photo.name ?? null,
      toma: tomaByPhoto[position] ?? null,
      fallback: results[position]?.fallback === true,
      inventory: results[position]?.inventory ?? null,
    })),
    verdicts: attributeVerdicts(results.map((result) => result.rawResponse)),
  };

  return {
    photos: results,
    rawResponse,
    result,
    photoDetail,
    recovered: { criteria: recoveredKeys.size, byArea },
    fallbackPhotos: results.filter((r) => r.fallback).length,
    routing,
    tokens: {
      input: results.reduce((s, r) => s + r.tokens.input, 0) + routingCost.tokens.input,
      output: results.reduce((s, r) => s + r.tokens.output, 0) + routingCost.tokens.output,
      total: results.reduce((s, r) => s + r.tokens.total, 0) + routingCost.tokens.total,
    },
    costUsd: results.reduce((s, r) => s + r.costUsd, 0) + routingCost.usd,
    processingTimeMs: Date.now() - startedAt,
  };
}
