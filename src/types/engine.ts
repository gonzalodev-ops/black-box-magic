/**
 * Engine v3 — Types
 *
 * Multi-industry configurable analysis engine.
 * These types define both the input (ClientConfig) and output (EngineV3Result).
 *
 * Three-state criteria (2026-12): every criterion can be `pass` (cumple),
 * `fail` (no cumple) or `not_visible` (no se ve). `not_visible` means the photo
 * does not support a judgment: it is NOT a failure and it does NOT count as
 * compliance. It marks that the photo has to be retaken. See
 * `spec/01-engine-v3.md` → "Estados por criterio" for the full policy.
 */

// ─── Industries ───

export const INDUSTRIES = [
  'qsr',
  'retail_btl',
  'construccion',
  'farmaceutica',
  'servicios',
  'operaciones',
] as const;

export type Industry = (typeof INDUSTRIES)[number];

// ─── Criterion states ───

export const CRITERION_STATUSES = ['pass', 'fail', 'not_visible'] as const;

/** `pass` = cumple, `fail` = no cumple, `not_visible` = no se ve en la foto. */
export type CriterionStatus = (typeof CRITERION_STATUSES)[number];

/** Status of an area or of the whole result. */
export type ResultStatus = 'passed' | 'failed' | 'inconclusive';

// ─── Client Configuration (input to the engine) ───

export interface ClientConfig {
  clientId: string;
  clientName: string;
  industry: Industry;

  evaluationAreas: EvaluationArea[];

  globalScoringMethod: 'weighted' | 'equal' | 'pass_fail';
  passingScore?: number; // 0-100 threshold for "passed"

  /**
   * Fraction (0-1) of an area's criterion weight that must be observable in the
   * photo for the area to count as evaluated. Below it the area is
   * `inconclusive` and the photo must be retaken. Default 0.5.
   * Optional: configs saved before this field existed stay valid.
   */
  minCoverage?: number;

  escalationRules: EscalationRule[];

  industryContext: string;
  customInstructions: string;

  referenceImages?: ReferenceImage[];

  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface EvaluationArea {
  id: string;
  name: string;
  description: string;
  weight: number; // 0-1, all weights should sum to ~1.0
  criteria: EvaluationCriterion[];
  applicableTo?: string[]; // photo types where this area applies
}

export interface EvaluationCriterion {
  id: string;
  name: string;
  type: 'binary' | 'scale' | 'count' | 'presence';
  description: string;
  weight: number;
  critical: boolean; // if failed, entire area fails
  scaleRange?: [number, number]; // for type 'scale' (e.g., [1, 5])
  /**
   * Toma del recorrido que cubre este criterio (id de `MVP_TOMAS`). El promotor
   * elige la toma de cada foto y el criterio se juzga solo con sus tomas.
   */
  toma?: string;
}

export interface ReferenceImage {
  url: string;
  label: 'correct' | 'incorrect';
  area: string; // which EvaluationArea this references
  description: string;
}

// ─── Escalation ───

export interface EscalationRule {
  id: string;
  trigger: EscalationTrigger;
  severity: 'low' | 'medium' | 'high' | 'critical';
  action: 'flag' | 'escalate' | 'block';
  notifyTo?: string;
  description: string; // human-readable, included in prompt as context
}

export type EscalationTrigger =
  | { type: 'global_score_below'; threshold: number }
  | { type: 'area_score_below'; areaId: string; threshold: number }
  | { type: 'critical_criterion_failed'; criterionId?: string }
  | { type: 'any_criterion_failed_in_area'; areaId: string }
  | { type: 'count_below'; criterionId: string; threshold: number }
  | { type: 'count_above'; criterionId: string; threshold: number }
  /**
   * Fires when a critical criterion could not be judged from the photo
   * (`not_visible`). It is not a failure: it is a retake request.
   * Omit `criterionId` for "any critical criterion" and `areaId` to scope it.
   */
  | { type: 'critical_criterion_not_visible'; criterionId?: string; areaId?: string };

// ─── Analysis Result (output from the engine) ───

export interface EngineV3Result {
  areas: AreaResult[];

  // Global scoring (calculated server-side, NOT by the LLM)
  /** null when no area had enough visible evidence to be scored. */
  globalScore: number | null;
  /** true only when outcome === 'passed'. */
  passed: boolean;
  /** passed | failed | inconclusive (inconclusive = retake the photo). */
  outcome: ResultStatus;
  /** 0-100: share of the configured weight that the photo actually showed. */
  coverage: number;
  /** 0-100: share of the rubric actually judged. Es el número que se muestra. */
  rubricCoverage?: number;
  /** true when the photo does not support a verdict and must be retaken. */
  retakeRequired: boolean;
  /** Human-readable reasons for retakeRequired (empty when false). */
  retakeReasons: string[];

  globalScoringMethod: 'weighted' | 'equal' | 'pass_fail';

  escalations: EscalationEvent[];

  summary: string;
  photoType?: string;

  // Metadata
  configId: string;
  configVersion: number;
  engine: 'engine-v3';
}

export interface AreaResult {
  areaId: string;
  areaName: string;
  /** null when no criterion in the area could be seen. */
  score: number | null; // 0-100, calculated server-side over visible criteria
  weight: number;
  /** true only when status === 'passed'. */
  passed: boolean;
  status: ResultStatus;
  /** 0-100: share of the area's criterion weight that was visible. */
  coverage: number;
  retakeRequired: boolean;
  criteria: CriterionResult[];
}

export interface CriterionResult {
  criterionId: string;
  criterionName: string;
  type: 'binary' | 'scale' | 'count' | 'presence';
  /** null when status === 'not_visible'. */
  rawValue: boolean | number | null;
  /** null when status === 'not_visible' (not scored, not counted as zero). */
  normalizedScore: number | null; // 0-100, calculated server-side
  critical: boolean;
  /** true only for a critical criterion whose status is 'fail'. */
  failed: boolean;
  status: CriterionStatus;
  /** true when the criterion counts toward the area score (status !== 'not_visible'). */
  scored: boolean;
  /** What is wrong, only when status === 'fail'. */
  failureReason?: string;
  /** Free note from the LLM (for `not_visible`: what blocked the view). */
  observation?: string;
}

export interface EscalationEvent {
  ruleId: string;
  trigger: string; // human-readable description of what triggered
  severity: 'low' | 'medium' | 'high' | 'critical';
  action: 'flag' | 'escalate' | 'block';
  reason: string;
}

// ─── Raw LLM Response (what the LLM returns before server-side scoring) ───

export interface RawLLMAreaResult {
  areaId: string;
  criteria: RawLLMCriterionResult[];
}

export interface RawLLMCriterionResult {
  criterionId: string;
  /** null when the criterion is not visible in the photo. */
  rawValue: boolean | number | null;
  /** Optional: the LLM's explicit state. When absent it is derived from rawValue. */
  status?: CriterionStatus;
  /** Only meaningful when status === 'fail'. */
  failureReason?: string;
  observation?: string;
}

export interface RawLLMResponse {
  photoType?: string;
  summary: string;
  areas: RawLLMAreaResult[];
}
