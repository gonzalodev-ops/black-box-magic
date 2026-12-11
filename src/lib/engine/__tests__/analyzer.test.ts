/**
 * Engine v3 — Analyzer unit tests
 *
 * Tests the deterministic scoring functions exported from analyzer.ts.
 * No Gemini calls, no config files — minimal fixtures only.
 */

import { describe, it, expect } from 'vitest';
import {
  normalizeRawValue,
  isCriterionFailed,
  scoreArea,
  calculateGlobalScore,
  deriveCriterionStatus,
  parseRawLLMResponse,
  DEFAULT_MIN_COVERAGE,
} from '@/lib/engine/analyzer';
import type {
  EvaluationArea,
  EvaluationCriterion,
  AreaResult,
  ClientConfig,
  RawLLMCriterionResult,
} from '@/types/engine';

// ─── Fixtures ───

function makeCriterion(overrides: Partial<EvaluationCriterion> = {}): EvaluationCriterion {
  return {
    id: 'c1',
    name: 'Test Criterion',
    type: 'binary',
    description: '',
    weight: 1,
    critical: false,
    ...overrides,
  };
}

function makeArea(
  criteria: EvaluationCriterion[],
  overrides: Partial<EvaluationArea> = {},
): EvaluationArea {
  return {
    id: 'area1',
    name: 'Test Area',
    description: '',
    weight: 1,
    criteria,
    ...overrides,
  };
}

function makeAreaResult(overrides: Partial<AreaResult> = {}): AreaResult {
  return {
    areaId: 'area1',
    areaName: 'Test Area',
    score: 100,
    weight: 1,
    passed: true,
    status: 'passed',
    coverage: 100,
    retakeRequired: false,
    criteria: [],
    ...overrides,
  };
}

function makeConfig(
  overrides: Partial<ClientConfig> = {},
): ClientConfig {
  return {
    clientId: 'test',
    clientName: 'Test Client',
    industry: 'qsr',
    evaluationAreas: [],
    globalScoringMethod: 'weighted',
    passingScore: 70,
    escalationRules: [],
    industryContext: '',
    customInstructions: '',
    version: 1,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    ...overrides,
  };
}

// ─── normalizeRawValue ───

describe('normalizeRawValue', () => {
  it('binary true → 100', () => {
    expect(normalizeRawValue(true, 'binary')).toBe(100);
  });

  it('binary false → 0', () => {
    expect(normalizeRawValue(false, 'binary')).toBe(0);
  });

  it('presence true → 100', () => {
    expect(normalizeRawValue(true, 'presence')).toBe(100);
  });

  it('presence false → 0', () => {
    expect(normalizeRawValue(false, 'presence')).toBe(0);
  });

  it('scale 3 in range [1, 5] → 50', () => {
    expect(normalizeRawValue(3, 'scale', [1, 5])).toBe(50);
  });

  it('scale 5 in range [1, 5] → 100', () => {
    expect(normalizeRawValue(5, 'scale', [1, 5])).toBe(100);
  });

  it('scale 1 in range [1, 5] → 0', () => {
    expect(normalizeRawValue(1, 'scale', [1, 5])).toBe(0);
  });

  it('count 0 → 0', () => {
    expect(normalizeRawValue(0, 'count')).toBe(0);
  });

  it('count 5 → 100', () => {
    expect(normalizeRawValue(5, 'count')).toBe(100);
  });
});

// ─── isCriterionFailed ───

describe('isCriterionFailed', () => {
  it('non-critical criterion → always false regardless of value', () => {
    expect(isCriterionFailed(false, 'binary', false)).toBe(false);
    expect(isCriterionFailed(0, 'count', false)).toBe(false);
    expect(isCriterionFailed(1, 'scale', false, [1, 5])).toBe(false);
  });

  it('critical binary false → true (failed)', () => {
    expect(isCriterionFailed(false, 'binary', true)).toBe(true);
  });

  it('critical binary true → false (not failed)', () => {
    expect(isCriterionFailed(true, 'binary', true)).toBe(false);
  });

  it('critical scale at minimum → true (failed)', () => {
    expect(isCriterionFailed(1, 'scale', true, [1, 5])).toBe(true);
  });

  it('critical scale above minimum → false (not failed)', () => {
    expect(isCriterionFailed(2, 'scale', true, [1, 5])).toBe(false);
  });
});

// ─── scoreArea ───

describe('scoreArea', () => {
  it('area with all criteria passing → score > 0, hasCriticalFailure false', () => {
    const area = makeArea([
      makeCriterion({ id: 'c1', type: 'binary', critical: true, weight: 1 }),
      makeCriterion({ id: 'c2', type: 'binary', critical: false, weight: 1 }),
    ]);

    const rawCriteria = [
      { criterionId: 'c1', rawValue: true as boolean | number },
      { criterionId: 'c2', rawValue: true as boolean | number },
    ];

    const { areaResult, hasCriticalFailure } = scoreArea(area, rawCriteria);

    expect(areaResult.score).toBeGreaterThan(0);
    expect(hasCriticalFailure).toBe(false);
  });

  it('area with critical failure → hasCriticalFailure true', () => {
    const area = makeArea([
      makeCriterion({ id: 'c1', type: 'binary', critical: true, weight: 1 }),
    ]);

    const rawCriteria = [
      { criterionId: 'c1', rawValue: false as boolean | number },
    ];

    const { hasCriticalFailure } = scoreArea(area, rawCriteria);

    expect(hasCriticalFailure).toBe(true);
  });
});

// ─── calculateGlobalScore ───

describe('calculateGlobalScore', () => {
  it('weighted method: scores weighted by area weight', () => {
    const areaResults: AreaResult[] = [
      makeAreaResult({ areaId: 'a1', score: 80, weight: 0.25, criteria: [] }),
      makeAreaResult({ areaId: 'a2', score: 40, weight: 0.75, criteria: [] }),
    ];
    const config = makeConfig({ globalScoringMethod: 'weighted', passingScore: 70 });

    const { globalScore, passed } = calculateGlobalScore(areaResults, config);

    // (80 * 0.25 + 40 * 0.75) / (0.25 + 0.75) = (20 + 30) / 1 = 50
    expect(globalScore).toBe(50);
    expect(passed).toBe(false);
  });

  it('equal method: simple average of area scores', () => {
    const areaResults: AreaResult[] = [
      makeAreaResult({ areaId: 'a1', score: 90, weight: 0.8, criteria: [] }),
      makeAreaResult({ areaId: 'a2', score: 70, weight: 0.2, criteria: [] }),
    ];
    const config = makeConfig({ globalScoringMethod: 'equal', passingScore: 70 });

    const { globalScore, passed } = calculateGlobalScore(areaResults, config);

    // (90 + 70) / 2 = 80
    expect(globalScore).toBe(80);
    expect(passed).toBe(true);
  });

  it('pass_fail method: passed only if all criticals pass', () => {
    const passingCriteria = [
      { criterionId: 'c1', criterionName: 'C1', type: 'binary' as const, rawValue: true as boolean | number, normalizedScore: 100, critical: true, failed: false, status: 'pass' as const, scored: true },
    ];
    const failingCriteria = [
      { criterionId: 'c2', criterionName: 'C2', type: 'binary' as const, rawValue: false as boolean | number, normalizedScore: 0, critical: true, failed: true, status: 'fail' as const, scored: true },
    ];

    const allPassingAreas: AreaResult[] = [
      makeAreaResult({ areaId: 'a1', score: 100, criteria: passingCriteria }),
    ];
    const someFailingAreas: AreaResult[] = [
      makeAreaResult({ areaId: 'a1', score: 100, criteria: passingCriteria }),
      makeAreaResult({ areaId: 'a2', score: 0, criteria: failingCriteria }),
    ];

    const config = makeConfig({ globalScoringMethod: 'pass_fail' });

    expect(calculateGlobalScore(allPassingAreas, config).passed).toBe(true);
    expect(calculateGlobalScore(someFailingAreas, config).passed).toBe(false);
  });
});
// ─── Three-state criteria (pass / fail / not_visible) ────────────────────────

describe('deriveCriterionStatus', () => {
  it('binary true → pass, false → fail', () => {
    expect(deriveCriterionStatus(true, 'binary')).toBe('pass');
    expect(deriveCriterionStatus(false, 'binary')).toBe('fail');
  });

  it('missing value → not_visible (never fail)', () => {
    expect(deriveCriterionStatus(null, 'binary')).toBe('not_visible');
    expect(deriveCriterionStatus(undefined, 'count')).toBe('not_visible');
  });

  it('scale at the minimum → fail, above it → pass', () => {
    expect(deriveCriterionStatus(1, 'scale', [1, 5])).toBe('fail');
    expect(deriveCriterionStatus(3, 'scale', [1, 5])).toBe('pass');
  });

  it('count 0 → fail, 4 → pass', () => {
    expect(deriveCriterionStatus(0, 'count')).toBe('fail');
    expect(deriveCriterionStatus(4, 'count')).toBe('pass');
  });

  it('understands state words returned as rawValue', () => {
    expect(deriveCriterionStatus('no_se_ve', 'binary')).toBe('not_visible');
    expect(deriveCriterionStatus('cumple', 'binary')).toBe('pass');
    expect(deriveCriterionStatus('no_cumple', 'binary')).toBe('fail');
  });
});

describe('normalizeRawValue — no visible', () => {
  it('null → null (not 0)', () => {
    expect(normalizeRawValue(null, 'binary')).toBeNull();
    expect(normalizeRawValue(undefined, 'count')).toBeNull();
  });
});

describe('scoreArea — criterio no visible', () => {
  it('excludes not_visible from the average and renormalizes (no penalty)', () => {
    const area = makeArea([
      makeCriterion({ id: 'c1', type: 'binary', weight: 1 }),
      makeCriterion({ id: 'c2', type: 'binary', weight: 1 }),
      makeCriterion({ id: 'c3', type: 'binary', weight: 1 }),
    ]);

    const { areaResult } = scoreArea(area, [
      { criterionId: 'c1', rawValue: true },
      { criterionId: 'c2', rawValue: null, status: 'not_visible' },
      { criterionId: 'c3', rawValue: true },
    ]);

    // Before the three-state change this scored 66.67 (the missing criterion counted as 0).
    expect(areaResult.score).toBe(100);
    expect(areaResult.coverage).toBeCloseTo(66.67, 1);
    expect(areaResult.status).toBe('passed');

    const notVisible = areaResult.criteria.find((c) => c.criterionId === 'c2')!;
    expect(notVisible.status).toBe('not_visible');
    expect(notVisible.scored).toBe(false);
    expect(notVisible.normalizedScore).toBeNull();
    expect(notVisible.failed).toBe(false);
  });

  it('drops any value the model sent for a not_visible criterion', () => {
    const area = makeArea([makeCriterion({ id: 'c1', type: 'binary', critical: true })]);
    const { areaResult } = scoreArea(area, [
      { criterionId: 'c1', rawValue: false, status: 'not_visible' },
    ]);

    expect(areaResult.criteria[0].rawValue).toBeNull();
    expect(areaResult.criteria[0].failed).toBe(false);
  });

  it('area with nothing visible → inconclusive, score null, retakeRequired', () => {
    const area = makeArea([
      makeCriterion({ id: 'c1', type: 'binary', weight: 1 }),
      makeCriterion({ id: 'c2', type: 'count', weight: 1 }),
    ]);

    const { areaResult, retakeRequired } = scoreArea(area, [
      { criterionId: 'c1', rawValue: null, status: 'not_visible' },
      { criterionId: 'c2', rawValue: null, status: 'not_visible' },
    ]);

    expect(areaResult.score).toBeNull();
    expect(areaResult.status).toBe('inconclusive');
    expect(areaResult.passed).toBe(false);
    expect(areaResult.coverage).toBe(0);
    expect(retakeRequired).toBe(true);
  });

  it('a criterion missing from the response is not_visible, not a failure', () => {
    const area = makeArea([makeCriterion({ id: 'c1', type: 'binary', critical: true })]);
    const { areaResult, hasCriticalFailure } = scoreArea(area, []);

    expect(areaResult.criteria[0].status).toBe('not_visible');
    expect(hasCriticalFailure).toBe(false);
    expect(areaResult.status).toBe('inconclusive');
  });

  it('a not_visible critical criterion blocks the pass but is not a failure', () => {
    const area = makeArea([
      makeCriterion({ id: 'c1', type: 'binary', critical: true, weight: 1 }),
      makeCriterion({ id: 'c2', type: 'binary', critical: false, weight: 1 }),
    ]);

    const { areaResult, hasCriticalFailure, hasCriticalNotVisible } = scoreArea(area, [
      { criterionId: 'c1', rawValue: null, status: 'not_visible' },
      { criterionId: 'c2', rawValue: true },
    ]);

    expect(hasCriticalFailure).toBe(false);
    expect(hasCriticalNotVisible).toBe(true);
    expect(areaResult.score).toBe(100);
    expect(areaResult.status).toBe('inconclusive');
    expect(areaResult.passed).toBe(false);
    expect(areaResult.retakeRequired).toBe(true);
  });

  it('a critical failure wins over an inconclusive area', () => {
    const area = makeArea([
      makeCriterion({ id: 'c1', type: 'binary', critical: true, weight: 1 }),
      makeCriterion({ id: 'c2', type: 'binary', critical: true, weight: 1 }),
    ]);

    const { areaResult } = scoreArea(area, [
      { criterionId: 'c1', rawValue: false },
      { criterionId: 'c2', rawValue: null, status: 'not_visible' },
    ]);

    expect(areaResult.status).toBe('failed');
    expect(areaResult.retakeRequired).toBe(false);
  });

  it('coverage below minCoverage → inconclusive', () => {
    const area = makeArea([
      makeCriterion({ id: 'c1', type: 'binary', weight: 1 }),
      makeCriterion({ id: 'c2', type: 'binary', weight: 1 }),
    ]);

    const rawCriteria: RawLLMCriterionResult[] = [
      { criterionId: 'c1', rawValue: true },
      { criterionId: 'c2', rawValue: null, status: 'not_visible' },
    ];

    // Exactly at the floor (50%) still evaluates.
    expect(scoreArea(area, rawCriteria).areaResult.status).toBe('passed');
    // A stricter client requires 80% of the weight to be visible.
    expect(scoreArea(area, rawCriteria, 70, { minCoverage: 0.8 }).areaResult.status).toBe(
      'inconclusive',
    );
  });

  it('default minCoverage is 0.5', () => {
    expect(DEFAULT_MIN_COVERAGE).toBe(0.5);
  });
});

describe('calculateGlobalScore — tres estados', () => {
  it('leaves areas without evidence out of the weighted average', () => {
    const areaResults: AreaResult[] = [
      makeAreaResult({ areaId: 'a1', score: 100, weight: 0.5 }),
      makeAreaResult({
        areaId: 'a2',
        score: null,
        weight: 0.5,
        status: 'inconclusive',
        passed: false,
        coverage: 0,
        retakeRequired: true,
        criteria: [],
      }),
    ];

    const result = calculateGlobalScore(areaResults, makeConfig());

    expect(result.globalScore).toBe(100);
    expect(result.outcome).toBe('inconclusive');
    expect(result.passed).toBe(false);
    expect(result.coverage).toBe(50);
    expect(result.retakeRequired).toBe(true);
  });

  it('no evaluable area at all → globalScore null', () => {
    const areaResults: AreaResult[] = [
      makeAreaResult({
        areaId: 'a1',
        score: null,
        weight: 1,
        status: 'inconclusive',
        passed: false,
        coverage: 0,
        retakeRequired: true,
      }),
    ];

    const result = calculateGlobalScore(areaResults, makeConfig());

    expect(result.globalScore).toBeNull();
    expect(result.outcome).toBe('inconclusive');
    expect(result.passed).toBe(false);
  });

  it('all areas visible and above the threshold → passed', () => {
    const areaResults: AreaResult[] = [
      makeAreaResult({ areaId: 'a1', score: 90, weight: 0.5 }),
      makeAreaResult({ areaId: 'a2', score: 80, weight: 0.5 }),
    ];

    const result = calculateGlobalScore(areaResults, makeConfig());

    expect(result.globalScore).toBe(85);
    expect(result.outcome).toBe('passed');
    expect(result.passed).toBe(true);
    expect(result.retakeRequired).toBe(false);
    expect(result.retakeReasons).toEqual([]);
  });

  it('pass_fail: a not_visible critical criterion makes the result inconclusive, not passed', () => {
    const areaResults: AreaResult[] = [
      makeAreaResult({
        areaId: 'a1',
        score: 100,
        criteria: [
          {
            criterionId: 'c1',
            criterionName: 'Extintor visible',
            type: 'binary',
            rawValue: null,
            normalizedScore: null,
            critical: true,
            failed: false,
            status: 'not_visible',
            scored: false,
          },
        ],
        status: 'inconclusive',
        passed: false,
        coverage: 0,
        retakeRequired: true,
      }),
    ];

    const result = calculateGlobalScore(areaResults, makeConfig({ globalScoringMethod: 'pass_fail' }));

    expect(result.outcome).toBe('inconclusive');
    expect(result.passed).toBe(false);
  });

  it('pass_fail: a critical failure fails the result', () => {
    const areaResults: AreaResult[] = [
      makeAreaResult({
        areaId: 'a1',
        score: 100,
        criteria: [
          {
            criterionId: 'c1',
            criterionName: 'Extintor visible',
            type: 'binary',
            rawValue: false,
            normalizedScore: 0,
            critical: true,
            failed: true,
            status: 'fail',
            scored: true,
          },
        ],
        status: 'failed',
        passed: false,
      }),
    ];

    const result = calculateGlobalScore(areaResults, makeConfig({ globalScoringMethod: 'pass_fail' }));

    expect(result.outcome).toBe('failed');
    expect(result.passed).toBe(false);
  });

  it('explains the retake in Spanish, naming the criterion and the area', () => {
    const areaResults: AreaResult[] = [
      makeAreaResult({
        areaId: 'a1',
        areaName: 'Seguridad',
        score: 100,
        weight: 1,
        status: 'inconclusive',
        passed: false,
        coverage: 50,
        retakeRequired: true,
        criteria: [
          {
            criterionId: 'c1',
            criterionName: 'Extintor visible',
            type: 'binary',
            rawValue: null,
            normalizedScore: null,
            critical: true,
            failed: false,
            status: 'not_visible',
            scored: false,
          },
        ],
      }),
    ];

    const result = calculateGlobalScore(areaResults, makeConfig());

    expect(result.retakeReasons.some((r) => r.includes('Extintor visible'))).toBe(true);
    expect(result.retakeReasons.some((r) => r.includes('Seguridad'))).toBe(true);
  });
});

describe('parseRawLLMResponse — tres estados', () => {
  const area = makeArea([
    makeCriterion({ id: 'c1', type: 'binary' }),
    makeCriterion({ id: 'c2', type: 'scale', scaleRange: [1, 5] }),
    makeCriterion({ id: 'c3', type: 'count' }),
  ]);
  const config = makeConfig({ evaluationAreas: [area] });

  it('reads the explicit status', () => {
    const parsed = parseRawLLMResponse(
      {
        summary: 'ok',
        areas: [
          {
            areaId: 'area1',
            criteria: [
              { criterionId: 'c1', status: 'pass', rawValue: true },
              { criterionId: 'c2', status: 'fail', rawValue: 1, failureReason: 'Sucio' },
              { criterionId: 'c3', status: 'not_visible', rawValue: null },
            ],
          },
        ],
      },
      config,
    );

    const criteria = parsed.areas[0].criteria;
    expect(criteria[0].status).toBe('pass');
    expect(criteria[1].status).toBe('fail');
    expect(criteria[1].failureReason).toBe('Sucio');
    expect(criteria[2].status).toBe('not_visible');
  });

  it('derives the status when the model does not send one (legacy shape)', () => {
    const parsed = parseRawLLMResponse(
      {
        summary: 'ok',
        areas: [
          {
            areaId: 'area1',
            criteria: [
              { criterionId: 'c1', rawValue: false },
              { criterionId: 'c2', rawValue: 3 },
              { criterionId: 'c3', rawValue: 0 },
            ],
          },
        ],
      },
      config,
    );

    const criteria = parsed.areas[0].criteria;
    expect(criteria[0].status).toBe('fail');
    expect(criteria[1].status).toBe('pass');
    expect(criteria[2].status).toBe('fail');
  });

  it('a criterion with no value at all becomes not_visible', () => {
    const parsed = parseRawLLMResponse(
      { summary: 'ok', areas: [{ areaId: 'area1', criteria: [{ criterionId: 'c1' }] }] },
      config,
    );

    expect(parsed.areas[0].criteria[0].status).toBe('not_visible');
    expect(parsed.areas[0].criteria[0].rawValue).toBeNull();
  });

  it('accepts Spanish state words', () => {
    const parsed = parseRawLLMResponse(
      {
        summary: 'ok',
        areas: [
          {
            areaId: 'area1',
            criteria: [
              { criterionId: 'c1', status: 'cumple', rawValue: true },
              { criterionId: 'c2', status: 'no se ve', rawValue: null },
            ],
          },
        ],
      },
      config,
    );

    expect(parsed.areas[0].criteria[0].status).toBe('pass');
    expect(parsed.areas[0].criteria[1].status).toBe('not_visible');
  });

  it('parsed not_visible criteria flow into scoring without penalty', () => {
    const parsed = parseRawLLMResponse(
      {
        summary: 'ok',
        areas: [
          {
            areaId: 'area1',
            criteria: [
              { criterionId: 'c1', status: 'pass', rawValue: true },
              { criterionId: 'c2', status: 'not_visible', rawValue: null },
              { criterionId: 'c3', status: 'pass', rawValue: 2 },
            ],
          },
        ],
      },
      config,
    );

    const { areaResult } = scoreArea(area, parsed.areas[0].criteria);
    expect(areaResult.score).toBe(100);
  });
});
