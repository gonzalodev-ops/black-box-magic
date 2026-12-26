/**
 * Engine v3 — Analyzer
 *
 * Orchestrates image analysis with a ClientConfig:
 * 1. Build prompt from config (prompt-builder)
 * 2. Call Gemini via existing analyzeImage() (gemini.ts — unchanged)
 * 3. Parse raw LLM response into criterion-level values
 * 4. Calculate scores server-side (deterministic)
 * 5. Evaluate escalation triggers (escalation.ts)
 * 6. Return EngineV3Result
 *
 * Scoring policy for the three states (see spec/01-engine-v3.md):
 * - `pass` and `fail` are the only states that score.
 * - `not_visible` is excluded from both the numerator and the denominator of
 *   the area average, so it neither rewards nor punishes the point of sale.
 *   The area is then renormalized over the criteria that could be seen.
 * - A critical criterion that is `not_visible` does not fail the area, but the
 *   area cannot be certified: it becomes `inconclusive` and the photo must be
 *   retaken. Same for an area whose visible weight falls below `minCoverage`.
 */

import { analyzeImage } from '@/lib/gemini';
import { buildAnalysisPrompt } from '@/lib/engine/prompt-builder';
import { selectAreasForPhotoType } from '@/lib/engine/photo-type';
import { runTwoPass } from '@/lib/engine/two-pass';
import { evaluateEscalation } from '@/lib/engine/escalation';
import type {
  ClientConfig,
  EngineV3Result,
  AreaResult,
  CriterionResult,
  CriterionStatus,
  EvaluationArea,
  EvaluationCriterion,
  RawLLMResponse,
  RawLLMCriterionResult,
  ResultStatus,
} from '@/types/engine';

/** Default share of an area's weight that must be visible to evaluate it. */
export const DEFAULT_MIN_COVERAGE = 0.5;

// ─── Status derivation ───

/**
 * Values an LLM may return that mean "the photo does not show this".
 * Kept permissive on purpose: models drift between English and Spanish labels.
 */
const NOT_VISIBLE_TOKENS = new Set([
  'not_visible',
  'notvisible',
  'no_visible',
  'no_se_ve',
  'noseve',
  'no visible',
  'no se ve',
  'invisible',
  'unknown',
  'null',
  'none',
  'n/a',
  'na',
  'nan',
  'undefined',
  '',
]);

const PASS_TOKENS = new Set(['pass', 'cumple', 'ok', 'true', 'si', 'sí', 'yes', 'visible']);
const FAIL_TOKENS = new Set(['fail', 'no_cumple', 'nocumple', 'no cumple', 'false', 'no']);

function normalizeToken(value: string): string {
  return value.trim().toLowerCase();
}

/** Reads an explicit status coming from the LLM, if it sent one. */
export function parseStatusToken(value: unknown): CriterionStatus | undefined {
  if (typeof value === 'boolean') return value ? 'pass' : 'fail';
  if (typeof value !== 'string') return undefined;
  const token = normalizeToken(value);
  if (PASS_TOKENS.has(token)) return 'pass';
  if (FAIL_TOKENS.has(token)) return 'fail';
  if (NOT_VISIBLE_TOKENS.has(token)) return 'not_visible';
  return undefined;
}

/**
 * Derives the criterion state from the raw value when the LLM did not send an
 * explicit status (older prompt shape, or a model that ignored the field).
 *
 * `null` / `undefined` means no evidence → `not_visible`, never `fail`.
 */
export function deriveCriterionStatus(
  rawValue: boolean | number | string | null | undefined,
  type: EvaluationCriterion['type'],
  scaleRange?: [number, number],
): CriterionStatus {
  if (rawValue === null || rawValue === undefined) return 'not_visible';

  if (typeof rawValue === 'string') {
    const explicit = parseStatusToken(rawValue);
    if (explicit) return explicit;
    const asNumber = Number(rawValue);
    if (Number.isNaN(asNumber)) return 'not_visible';
    return deriveCriterionStatus(asNumber, type, scaleRange);
  }

  switch (type) {
    case 'binary':
    case 'presence':
      return rawValue === true || rawValue === 1 ? 'pass' : 'fail';

    case 'scale': {
      if (!scaleRange) return 'not_visible';
      const [min] = scaleRange;
      return Number(rawValue) <= min ? 'fail' : 'pass';
    }

    case 'count':
      return Number(rawValue) > 0 ? 'pass' : 'fail';
  }
}

// ─── Scoring ───

/**
 * Normalizes a raw value to 0-100. Returns null when there is nothing to score
 * (value missing / not visible) — null is not the same as 0.
 */
export function normalizeRawValue(
  rawValue: boolean | number | null | undefined,
  type: EvaluationCriterion['type'],
  scaleRange?: [number, number],
): number | null {
  if (rawValue === null || rawValue === undefined) return null;

  switch (type) {
    case 'binary':
    case 'presence':
      return rawValue === true || rawValue === 1 ? 100 : 0;

    case 'scale': {
      const value = Number(rawValue);
      if (!scaleRange) return 0;
      const [min, max] = scaleRange;
      if (max === min) return 100;
      const clamped = Math.max(min, Math.min(max, value));
      return ((clamped - min) / (max - min)) * 100;
    }

    case 'count': {
      // Count criteria: any count > 0 scores 100, 0 scores 0
      // More nuanced scoring can be added later via threshold-based normalization
      const count = Number(rawValue);
      return count > 0 ? 100 : 0;
    }
  }
}

/**
 * True when a critical criterion failed. `not_visible` is never a failure.
 * Kept for backwards compatibility; the status-aware path is inside scoreArea.
 */
export function isCriterionFailed(
  rawValue: boolean | number | null | undefined,
  type: EvaluationCriterion['type'],
  critical: boolean,
  scaleRange?: [number, number],
): boolean {
  if (!critical) return false;
  return deriveCriterionStatus(rawValue, type, scaleRange) === 'fail';
}

export interface ScoreAreaOptions {
  /** 0-1, default DEFAULT_MIN_COVERAGE. */
  minCoverage?: number;
}

export function scoreArea(
  area: EvaluationArea,
  rawCriteria: RawLLMCriterionResult[],
  passingScore: number = 70,
  options: ScoreAreaOptions = {},
): {
  areaResult: AreaResult;
  hasCriticalFailure: boolean;
  hasCriticalNotVisible: boolean;
  retakeRequired: boolean;
} {
  const minCoverage = options.minCoverage ?? DEFAULT_MIN_COVERAGE;
  const criterionResults: CriterionResult[] = [];
  let hasCriticalFailure = false;
  let hasCriticalNotVisible = false;

  for (const criterion of area.criteria) {
    const rawMatch = rawCriteria.find((r) => r.criterionId === criterion.id);
    const declaredStatus =
      rawMatch?.status ??
      deriveCriterionStatus(rawMatch?.rawValue ?? null, criterion.type, criterion.scaleRange);

    // Without a value there is nothing to judge: a `pass` with no value is still
    // "no evidence", so it is treated as not_visible instead of scoring 0.
    const status: CriterionStatus =
      declaredStatus === 'not_visible' || rawMatch?.rawValue == null ? 'not_visible' : declaredStatus;

    const scored = status !== 'not_visible';
    // A `not_visible` criterion carries no value: drop whatever the model sent.
    const rawValue = scored ? (rawMatch?.rawValue ?? null) : null;
    const normalizedScore = scored
      ? normalizeRawValue(rawValue, criterion.type, criterion.scaleRange)
      : null;
    const failed = criterion.critical && status === 'fail';

    if (failed) hasCriticalFailure = true;
    if (criterion.critical && status === 'not_visible') hasCriticalNotVisible = true;

    criterionResults.push({
      criterionId: criterion.id,
      criterionName: criterion.name,
      type: criterion.type,
      rawValue,
      normalizedScore,
      critical: criterion.critical,
      failed,
      status,
      scored,
      failureReason: status === 'fail' ? rawMatch?.failureReason : undefined,
      observation: rawMatch?.observation,
    });
  }

  // Area score: weighted average over the criteria that could be seen.
  // `not_visible` criteria leave both the numerator and the denominator.
  const totalWeight = area.criteria.reduce((sum, c) => sum + c.weight, 0);
  const observableWeight = area.criteria.reduce(
    (sum, c) => sum + (criterionResults.find((cr) => cr.criterionId === c.id)?.scored ? c.weight : 0),
    0,
  );

  const areaScore =
    observableWeight > 0
      ? criterionResults.reduce((sum, cr) => {
          const criterion = area.criteria.find((c) => c.id === cr.criterionId)!;
          if (!cr.scored || cr.normalizedScore === null) return sum;
          return sum + cr.normalizedScore * (criterion.weight / observableWeight);
        }, 0)
      : null;

  const coverage = totalWeight > 0 ? (observableWeight / totalWeight) * 100 : 0;

  let status: ResultStatus;
  if (hasCriticalFailure) {
    status = 'failed';
  } else if (areaScore === null) {
    status = 'inconclusive';
  } else if (hasCriticalNotVisible || observableWeight / (totalWeight || 1) < minCoverage) {
    status = 'inconclusive';
  } else {
    status = areaScore >= passingScore ? 'passed' : 'failed';
  }

  return {
    areaResult: {
      areaId: area.id,
      areaName: area.name,
      score: areaScore === null ? null : Math.round(areaScore * 100) / 100,
      weight: area.weight,
      passed: status === 'passed',
      status,
      coverage: Math.round(coverage * 100) / 100,
      retakeRequired: status === 'inconclusive',
      criteria: criterionResults,
    },
    hasCriticalFailure,
    hasCriticalNotVisible,
    retakeRequired: status === 'inconclusive',
  };
}

export interface GlobalScore {
  globalScore: number | null;
  passed: boolean;
  outcome: ResultStatus;
  coverage: number;
  /** Cobertura de la rúbrica: % del peso de los criterios que se pudieron juzgar. */
  rubricCoverage: number;
  retakeRequired: boolean;
  retakeReasons: string[];
}

/**
 * Cobertura honesta: qué parte de la rúbrica quedó juzgada. Se cuenta sobre los
 * criterios que el motor evaluó, con su peso, no sobre el promedio de las áreas.
 */
export function computeRubricCoverage(areaResults: AreaResult[], config: ClientConfig): number {
  const weightsByArea = new Map(
    config.evaluationAreas.map((area) => [area.id, new Map(area.criteria.map((c) => [c.id, c.weight]))]),
  );
  let totalWeight = 0;
  let observableWeight = 0;
  for (const area of areaResults) {
    const weights = weightsByArea.get(area.areaId);
    for (const criterion of area.criteria) {
      const weight = weights?.get(criterion.criterionId) ?? 1;
      totalWeight += weight;
      if (criterion.scored) observableWeight += weight;
    }
  }
  if (totalWeight <= 0) return 0;
  return Math.round((observableWeight / totalWeight) * 10000) / 100;
}

function buildRetakeReasons(areaResults: AreaResult[], minCoverage: number): string[] {
  const reasons: string[] = [];

  for (const area of areaResults) {
    if (!area.retakeRequired) continue;

    for (const criterion of area.criteria) {
      if (criterion.critical && criterion.status === 'not_visible') {
        reasons.push(
          `Área "${area.areaName}": el criterio crítico "${criterion.criterionName}" no se ve en la foto.`,
        );
      }
    }

    if (area.coverage < minCoverage * 100) {
      reasons.push(
        `Área "${area.areaName}": solo se ve ${Math.round(area.coverage)}% del peso evaluable (mínimo ${Math.round(
          minCoverage * 100,
        )}%).`,
      );
    } else if (area.score === null) {
      reasons.push(`Área "${area.areaName}": ningún criterio del área se ve en la foto.`);
    }
  }

  return reasons;
}

export function calculateGlobalScore(
  areaResults: AreaResult[],
  config: ClientConfig,
): GlobalScore {
  const minCoverage = config.minCoverage ?? DEFAULT_MIN_COVERAGE;
  const passingScore = config.passingScore ?? 70;
  // Only areas that actually support a verdict feed the global score. An area
  // with no visible evidence has `score: null` and drops out; an area whose
  // coverage is below `minCoverage` — or whose critical criterion is not visible
  // — keeps a numeric score for display but is `inconclusive`, so it must not
  // decide the global score either. Otherwise a photo that shows 3% of the
  // store could produce "60/100, no cumple" out of a single partially seen area.
  const scoredAreas = areaResults.filter(
    (a): a is AreaResult & { score: number } => a.score !== null && a.status !== 'inconclusive',
  );

  const weightedTotal = scoredAreas.reduce((sum, a) => sum + a.weight, 0);
  const weightedScore =
    weightedTotal > 0 ? scoredAreas.reduce((sum, a) => sum + a.score * (a.weight / weightedTotal), 0) : null;

  const totalAreaWeight = areaResults.reduce((sum, a) => sum + a.weight, 0);
  const coverage =
    totalAreaWeight > 0
      ? areaResults.reduce((sum, a) => sum + a.coverage * (a.weight / totalAreaWeight), 0)
      : 0;

  // Cobertura de la rúbrica: peso de los criterios que se pudieron juzgar sobre
  // el peso de todos los criterios evaluados. Es el número que se muestra en la
  // página. `coverage` promedia la cobertura de cada área y por eso infla el
  // resultado cuando las áreas chicas se ven completas: una visita que resolvió
  // 20 de 64 criterios decía 37 % de cobertura.
  const rubricCoverage = computeRubricCoverage(areaResults, config);

  let globalScore: number | null;
  let outcome: ResultStatus;

  switch (config.globalScoringMethod) {
    case 'weighted':
    case 'equal': {
      globalScore =
        scoredAreas.length === 0
          ? null
          : config.globalScoringMethod === 'weighted'
            ? weightedScore
            : scoredAreas.reduce((sum, a) => sum + a.score, 0) / scoredAreas.length;

      if (globalScore === null) {
        outcome = 'inconclusive';
      } else if (globalScore < passingScore) {
        outcome = 'failed';
      } else if (areaResults.some((a) => a.status === 'inconclusive')) {
        // The visible part passes, but the photo does not support a verdict.
        outcome = 'inconclusive';
      } else {
        outcome = 'passed';
      }
      break;
    }

    case 'pass_fail': {
      // Score is average of scored area scores, for reporting purposes only.
      globalScore =
        scoredAreas.length > 0
          ? scoredAreas.reduce((sum, a) => sum + a.score, 0) / scoredAreas.length
          : null;

      const anyCriticalFailure = areaResults.some((area) =>
        area.criteria.some((c) => c.critical && c.failed),
      );
      const anyInconclusive = areaResults.some((a) => a.status === 'inconclusive');

      if (anyCriticalFailure) outcome = 'failed';
      else if (anyInconclusive || globalScore === null) outcome = 'inconclusive';
      else outcome = 'passed';
      break;
    }
  }

  const retakeRequired = areaResults.some((a) => a.retakeRequired);

  return {
    globalScore: globalScore === null ? null : Math.round(globalScore * 100) / 100,
    passed: outcome === 'passed',
    outcome,
    coverage: Math.round(coverage * 100) / 100,
    rubricCoverage,
    retakeRequired,
    retakeReasons: retakeRequired ? buildRetakeReasons(areaResults, minCoverage) : [],
  };
}

// ─── LLM Response Parsing ───

function readRawValue(rc: Record<string, unknown>): boolean | number | null {
  const raw = rc.rawValue ?? rc.value ?? rc.valor;

  if (typeof raw === 'boolean' || typeof raw === 'number') return raw;

  if (typeof raw === 'string') {
    const token = normalizeToken(raw);
    if (NOT_VISIBLE_TOKENS.has(token)) return null;
    if (token === 'true') return true;
    if (token === 'false') return false;
    const asNumber = Number(raw);
    if (!Number.isNaN(asNumber)) return asNumber;
    // A state word in rawValue (e.g. "no_cumple") means no numeric value.
    return null;
  }

  // Missing value: no evidence. Not a failure.
  return null;
}

export function parseRawLLMResponse(
  data: Record<string, unknown>,
  config: ClientConfig,
): RawLLMResponse {
  const areas = (data.areas as Array<Record<string, unknown>>) ?? [];

  return {
    photoType: (data.photoType as string) ?? undefined,
    summary: (data.summary as string) ?? '',
    areas: areas.map((rawArea) => {
      const areaId = rawArea.areaId as string;
      const rawCriteria = (rawArea.criteria as Array<Record<string, unknown>>) ?? [];

      return {
        areaId,
        criteria: rawCriteria.map((rc) => {
          const criterionId = rc.criterionId as string;
          const configCriterion = config.evaluationAreas
            .flatMap((a) => a.criteria)
            .find((c) => c.id === criterionId);

          const rawValue = readRawValue(rc);
          const explicitStatus =
            parseStatusToken(rc.status) ?? parseStatusToken(rc.estado) ?? parseStatusToken(rc.result);
          const status =
            explicitStatus ??
            (configCriterion
              ? deriveCriterionStatus(rawValue, configCriterion.type, configCriterion.scaleRange)
              : deriveCriterionStatus(rawValue, 'binary'));

          return {
            criterionId,
            rawValue,
            status,
            failureReason: (rc.failureReason as string) ?? undefined,
            observation: (rc.observation as string) ?? undefined,
          };
        }),
      };
    }),
  };
}

// ─── Public API ───

export interface AnalyzeOptions {
  /**
   * Photo type declared by the caller (retail_shelf, facade, …). Only the areas
   * whose `applicableTo` covers it are evaluated, so the photo is not punished
   * for criteria it could never show. Omitted → every area, as before.
   */
  photoType?: string | null;
  /** Gemini call timeout in milliseconds. Default 55s. */
  timeoutMs?: number;
  /**
   * Output token ceiling for the model call. Defaults to the Gemini client's
   * 8192. A config with dozens of criteria (64 criteria ≈ 4k tokens of JSON)
   * needs more headroom so the response is not cut mid-JSON.
   */
  maxOutputTokens?: number;
}

export interface AnalyzeWithConfigResult {
  result: EngineV3Result;
  model: string;
  tokens: { input: number; output: number; total: number };
  processing_time_ms: number;
}

export type EngineMode = 'single' | 'two-pass';

/**
 * Which engine answers a photo.
 *
 * `two-pass` only when the operator asked for it AND there is an OpenRouter key:
 * a half-configured deployment must keep working exactly as it does today.
 */
export function resolveEngineMode(env: NodeJS.ProcessEnv = process.env): EngineMode {
  const requested = (env.BBM_ENGINE_MODE ?? 'single').trim().toLowerCase();
  if (requested !== 'two-pass') return 'single';
  return env.OPENROUTER_API_KEY ? 'two-pass' : 'single';
}

export interface PassResult {
  rawResponse: RawLLMResponse;
  model: string;
  tokens: { input: number; output: number; total: number };
  processing_time_ms: number;
}

/** Today's path: one Gemini call that both decides and writes. */
export async function runSinglePass(
  imageBase64: string,
  mimeType: string,
  config: ClientConfig,
  apiKey: string,
  options: AnalyzeOptions,
): Promise<PassResult> {
  const timeoutMs = options.timeoutMs ?? 55000;
  const prompt = buildAnalysisPrompt(config, { photoType: options.photoType });
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const geminiResult = await Promise.race([
      analyzeImage(imageBase64, mimeType, prompt, apiKey, options.maxOutputTokens),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Gemini analysis timeout')), timeoutMs);
      }),
    ]);
    clearTimeout(timeoutId);

    return {
      rawResponse: parseRawLLMResponse(geminiResult.data, config),
      model: geminiResult.model,
      tokens: geminiResult.tokens,
      processing_time_ms: geminiResult.processing_time_ms,
    };
  } catch (error) {
    clearTimeout(timeoutId);
    throw error;
  }
}

/** Two passes: a decision model that only decides, a writer that only writes. */
async function runTwoPassPass(
  imageBase64: string,
  mimeType: string,
  config: ClientConfig,
  apiKey: string,
  options: AnalyzeOptions,
): Promise<PassResult> {
  const pass = await runTwoPass(imageBase64, mimeType, config, {
    photoType: options.photoType,
    apiKey,
    decisionModel: process.env.BBM_DECISION_MODEL || undefined,
    describeModel: process.env.BBM_DESCRIBE_MODEL || undefined,
    reasoningEffort: (process.env.BBM_DESCRIBE_REASONING as 'none' | 'low' | 'medium' | 'high') || 'none',
    timeoutMs: options.timeoutMs ?? 45000,
  });

  return {
    rawResponse: pass.rawResponse,
    model: pass.model,
    tokens: pass.tokens,
    processing_time_ms: pass.processingTimeMs,
  };
}

export async function analyzeWithConfig(
  imageBase64: string,
  mimeType: string,
  config: ClientConfig,
  apiKey: string,
  options: AnalyzeOptions = {},
): Promise<AnalyzeWithConfigResult> {
  // The prompt and the scoring must agree on which areas this photo is judged
  // against: a filtered prompt with unfiltered scoring would score the missing
  // areas as `not_visible` and send every photo to a retake.
  const selection = selectAreasForPhotoType(config.evaluationAreas, options.photoType);

  let pass: PassResult;
  if (resolveEngineMode() === 'two-pass') {
    try {
      pass = await runTwoPassPass(
        imageBase64,
        mimeType,
        config,
        process.env.OPENROUTER_API_KEY as string,
        options,
      );
    } catch (error) {
      // A failing decision pass must not cost the photo: fall back to the path
      // that already works, and leave a trace in the logs.
      console.error(
        'Two-pass engine failed, falling back to single pass:',
        error instanceof Error ? error.message : String(error),
      );
      pass = await runSinglePass(imageBase64, mimeType, config, apiKey, options);
    }
  } else {
    pass = await runSinglePass(imageBase64, mimeType, config, apiKey, options);
  }

  const rawResponse = pass.rawResponse;

  // Score each area server-side
  const areaResults: AreaResult[] = selection.areas.map((area) => {
    const rawArea = rawResponse.areas.find((a) => a.areaId === area.id);
    const rawCriteria = rawArea?.criteria ?? [];
    const { areaResult } = scoreArea(area, rawCriteria, config.passingScore ?? 70, {
      minCoverage: config.minCoverage,
    });
    return areaResult;
  });

  // Calculate global score
  const { globalScore, passed, outcome, coverage, rubricCoverage, retakeRequired, retakeReasons } =
    calculateGlobalScore(areaResults, config);

  // Build partial result for escalation evaluation
  const engineResult: EngineV3Result = {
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

  // Evaluate escalation triggers
  engineResult.escalations = evaluateEscalation(engineResult, config.escalationRules);

  return {
    result: engineResult,
    model: pass.model,
    tokens: pass.tokens,
    processing_time_ms: pass.processing_time_ms,
  };
}
