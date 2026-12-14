import { describe, it, expect } from 'vitest';
import { calculateGlobalScore, scoreArea } from '@/lib/engine/analyzer';
import type { AreaResult, ClientConfig, EvaluationArea } from '@/types/engine';

const area = (id: string, weight: number, criteria: number): EvaluationArea => ({
  id,
  name: id,
  description: id,
  weight,
  criteria: Array.from({ length: criteria }, (_, i) => ({
    id: `${id}_c${i}`,
    name: `${id} ${i}`,
    type: 'binary' as const,
    description: 'x',
    weight: 1 / criteria,
    critical: false,
  })),
});

const config = (areas: EvaluationArea[]): ClientConfig => ({
  clientId: 'test',
  clientName: 'test',
  industry: 'retail_btl',
  evaluationAreas: areas,
  globalScoringMethod: 'weighted',
  passingScore: 70,
  minCoverage: 0.3,
  escalationRules: [],
  industryContext: '',
  customInstructions: '',
  version: 1,
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
});

describe('foto sin evidencia: sin puntaje y sin veredicto', () => {
  it('an area where nothing is visible scores null and is inconclusive', () => {
    const a = area('a', 1, 4);
    const { areaResult } = scoreArea(
      a,
      a.criteria.map((c) => ({ criterionId: c.id, rawValue: null, status: 'not_visible' as const })),
      70,
      { minCoverage: 0.3 },
    );
    expect(areaResult.score).toBeNull();
    expect(areaResult.status).toBe('inconclusive');
    expect(areaResult.coverage).toBe(0);
  });

  it('a photo with zero coverage yields no global score and no failure verdict', () => {
    const a = area('a', 0.6, 3);
    const b = area('b', 0.4, 2);
    const results: AreaResult[] = [a, b].map((x) => {
      const { areaResult } = scoreArea(
        x,
        x.criteria.map((c) => ({ criterionId: c.id, rawValue: null, status: 'not_visible' as const })),
        70,
        { minCoverage: 0.3 },
      );
      return areaResult;
    });

    const global = calculateGlobalScore(results, config([a, b]));
    expect(global.globalScore).toBeNull();
    expect(global.outcome).toBe('inconclusive');
    expect(global.passed).toBe(false);
    expect(global.retakeRequired).toBe(true);
    expect(global.coverage).toBe(0);
  });

  it('an area below the coverage threshold does not decide the global score', () => {
    // Area "a" is 6 criteria; only one is visible and it passes (score 100,
    // coverage 16.7 % < 30 %) → the area is inconclusive even though it has a
    // numeric score. That number used to leak into the global score and turned
    // a black photo into "60/100, no cumple".
    const a = area('a', 0.5, 6);
    const b = area('b', 0.5, 2);
    const rawA = a.criteria.map((c, i) => ({
      criterionId: c.id,
      rawValue: i === 0 ? true : null,
      status: (i === 0 ? 'pass' : 'not_visible') as 'pass' | 'not_visible',
    }));
    const { areaResult: resultA } = scoreArea(a, rawA, 70, { minCoverage: 0.3 });
    expect(resultA.score).toBe(100);
    expect(resultA.status).toBe('inconclusive');

    const { areaResult: resultB } = scoreArea(
      b,
      b.criteria.map((c) => ({ criterionId: c.id, rawValue: null, status: 'not_visible' as const })),
      70,
      { minCoverage: 0.3 },
    );

    const global = calculateGlobalScore([resultA, resultB], config([a, b]));
    expect(global.globalScore).toBeNull();
    expect(global.outcome).toBe('inconclusive');
    expect(global.passed).toBe(false);
  });

  it('still scores normally when the photo does show enough', () => {
    const a = area('a', 1, 2);
    const { areaResult } = scoreArea(
      a,
      [
        { criterionId: 'a_c0', rawValue: true, status: 'pass' as const },
        { criterionId: 'a_c1', rawValue: false, status: 'fail' as const },
      ],
      70,
      { minCoverage: 0.3 },
    );
    expect(areaResult.status).toBe('failed');
    const global = calculateGlobalScore([areaResult], config([a]));
    expect(global.globalScore).toBe(50);
    expect(global.outcome).toBe('failed');
  });
});
