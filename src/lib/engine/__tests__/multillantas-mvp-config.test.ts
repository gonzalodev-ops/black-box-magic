import { describe, it, expect } from 'vitest';
import { clientConfigSchema } from '@/lib/engine/config';
import {
  MULTILLANTAS_MVP_CONFIG,
  MVP_PHOTO_TYPES,
  MVP_CLIENT_ID,
} from '@/lib/engine/mvp/multillantas-mvp-config';

const areas = MULTILLANTAS_MVP_CONFIG.evaluationAreas;
const criteria = areas.flatMap((area) => area.criteria);

describe('Multi Llantas MVP config', () => {
  it('passes the same validation as a saved client config', () => {
    expect(() => clientConfigSchema.parse(MULTILLANTAS_MVP_CONFIG)).not.toThrow();
  });

  it('covers the whole catalog: 64 criteria in 10 areas', () => {
    expect(areas).toHaveLength(10);
    expect(criteria).toHaveLength(64);
  });

  it('stays inside the engine limits (10 areas, 15 criteria per area)', () => {
    expect(areas.length).toBeLessThanOrEqual(10);
    for (const area of areas) {
      expect(area.criteria.length).toBeLessThanOrEqual(15);
      expect(area.criteria.length).toBeGreaterThan(0);
    }
  });

  it('merges the last two catalog areas instead of dropping criteria', () => {
    const merged = areas.find((area) => area.id === 'servicio_registro');
    expect(merged).toBeDefined();
    expect(merged?.criteria).toHaveLength(8);
    expect(merged?.criteria.map((criterion) => criterion.id)).toContain('area_espera_habilitada');
    expect(merged?.criteria.map((criterion) => criterion.id)).toContain('cobertura_set_completa');
  });

  it('weights the areas to 1 and the criteria to 1 inside each area', () => {
    expect(areas.reduce((sum, area) => sum + area.weight, 0)).toBeCloseTo(1, 5);
    for (const area of areas) {
      const total = area.criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
      expect(total).toBeCloseTo(1, 5);
    }
  });

  it('uses unique ids, so every criterion can be scored on its own', () => {
    const areaIds = new Set(areas.map((area) => area.id));
    expect(areaIds.size).toBe(areas.length);
    const criterionIds = new Set(criteria.map((criterion) => criterion.id));
    expect(criterionIds.size).toBe(criteria.length);
  });

  it('keeps every photo type the page offers inside the engine list', () => {
    const known = new Set(['retail_shelf', 'facade', 'condition', 'promotional', 'equipment', 'general']);
    for (const type of MVP_PHOTO_TYPES) {
      expect(known.has(type.value)).toBe(true);
    }
  });

  it('uses a stable client id so results are traceable', () => {
    expect(MULTILLANTAS_MVP_CONFIG.clientId).toBe(MVP_CLIENT_ID);
  });
});
