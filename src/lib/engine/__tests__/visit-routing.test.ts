import { describe, it, expect } from 'vitest';
import { buildTomaIndex, configForToma, tomaLabelOf } from '@/lib/engine/visit-routing';
import { resolveVisitRouting } from '@/lib/engine/visit-aggregation';
import { MULTILLANTAS_MVP_CONFIG } from '@/lib/engine/mvp/multillantas-mvp-config';

const AREAS = MULTILLANTAS_MVP_CONFIG.evaluationAreas;

describe('ruteo por toma', () => {
  it('lee la toma del pie de foto de cada criterio', () => {
    const index = buildTomaIndex(AREAS);
    expect(index.usable).toBe(true);
    const all = AREAS.flatMap((area) => area.criteria);
    for (const criterion of all) {
      expect(tomaLabelOf(criterion), criterion.id).toBeTruthy();
      expect(index.byCriterion.get(criterion.id)).toBe(tomaLabelOf(criterion));
    }
    for (const label of index.labels) {
      expect(index.byToma.get(label)!.length).toBeGreaterThan(0);
    }
    const total = index.labels.reduce((sum, label) => sum + index.byToma.get(label)!.length, 0);
    expect(total).toBe(all.length);
  });

  it('deja solo los criterios de la toma pedida', () => {
    const index = buildTomaIndex(AREAS);
    const label = index.labels[0];
    const filtered = configForToma(MULTILLANTAS_MVP_CONFIG, label);
    const criteria = filtered.evaluationAreas.flatMap((area) => area.criteria);
    expect(criteria.length).toBe(index.byToma.get(label)!.length);
    for (const criterion of criteria) expect(tomaLabelOf(criterion)).toBe(label);
    for (const area of filtered.evaluationAreas) expect(area.criteria.length).toBeGreaterThan(0);
  });

  it('sin toma reconocida deja el catálogo completo', () => {
    const filtered = configForToma(MULTILLANTAS_MVP_CONFIG, null);
    expect(filtered).toBe(MULTILLANTAS_MVP_CONFIG);
  });

  it('el ruteo viene encendido y se apaga con BBM_VISIT_ROUTING=off', () => {
    expect(resolveVisitRouting({} as NodeJS.ProcessEnv)).toBe(true);
    expect(resolveVisitRouting({ BBM_VISIT_ROUTING: 'off' } as NodeJS.ProcessEnv)).toBe(false);
  });
});
