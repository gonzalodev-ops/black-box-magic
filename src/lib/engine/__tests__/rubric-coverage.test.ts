/**
 * Cobertura de la rúbrica.
 *
 * El número que ve el cliente decía 37 % cuando solo 20 de 64 criterios se
 * habían resuelto, porque se promediaba la cobertura de cada área. La cobertura
 * que se muestra ahora es el peso de los criterios juzgados sobre el peso total:
 * si dice 31 %, son 20 de 64.
 */

import { describe, expect, it } from 'vitest';
import { calculateGlobalScore, computeRubricCoverage, scoreArea } from '@/lib/engine/analyzer';
import { MULTILLANTAS_MVP_CONFIG as CFG } from '@/lib/engine/mvp/multillantas-mvp-config';
import type { RawLLMCriterionResult } from '@/types/engine';

function rawFor(visibleAreaIds: string[]): RawLLMCriterionResult[] {
  return CFG.evaluationAreas.flatMap((area) =>
    area.criteria.map((criterion) => ({
      criterionId: criterion.id,
      rawValue: visibleAreaIds.includes(area.id) ? true : null,
      status: visibleAreaIds.includes(area.id) ? ('pass' as const) : ('not_visible' as const),
    })),
  );
}

function areaResultsFor(visibleAreaIds: string[]) {
  const raw = rawFor(visibleAreaIds);
  return CFG.evaluationAreas.map((area) => {
    const areaRaw = raw.filter((r) => area.criteria.some((c) => c.id === r.criterionId));
    const { areaResult } = scoreArea(area, areaRaw, CFG.passingScore ?? 70, {
      minCoverage: CFG.minCoverage,
    });
    return areaResult;
  });
}

describe('computeRubricCoverage', () => {
  it('cuenta criterios juzgados sobre el total, no el promedio de las áreas', () => {
    const areaResults = areaResultsFor([CFG.evaluationAreas[0].id]);
    const totalWeight = CFG.evaluationAreas.reduce(
      (sum, area) => sum + area.criteria.reduce((s, c) => s + c.weight, 0),
      0,
    );
    const visibleWeight = CFG.evaluationAreas[0].criteria.reduce((s, c) => s + c.weight, 0);

    expect(computeRubricCoverage(areaResults, CFG)).toBeCloseTo((visibleWeight / totalWeight) * 100, 1);
    // Una sola área de diez vista completa no puede dar 100 %.
    expect(computeRubricCoverage(areaResults, CFG)).toBeLessThan(30);
  });

  it('no pasa del 100 % y es 0 sin evidencia', () => {
    const none = areaResultsFor([]);
    expect(computeRubricCoverage(none, CFG)).toBe(0);

    const all = areaResultsFor(CFG.evaluationAreas.map((area) => area.id));
    expect(computeRubricCoverage(all, CFG)).toBe(100);
  });

  it('el resultado global trae la cobertura de la rúbrica', () => {
    const areaResults = areaResultsFor([CFG.evaluationAreas[0].id]);
    const global = calculateGlobalScore(areaResults, CFG);
    expect(global.rubricCoverage).toBe(computeRubricCoverage(areaResults, CFG));
  });
});
