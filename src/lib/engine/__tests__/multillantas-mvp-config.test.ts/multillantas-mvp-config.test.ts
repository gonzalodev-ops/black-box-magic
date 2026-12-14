import { describe, it, expect } from 'vitest';
import { clientConfigSchema } from '@/lib/engine/config';
import {
  MULTILLANTAS_MVP_CONFIG,
  MVP_PHOTO_TYPES,
  MVP_CLIENT_ID,
} from '@/lib/engine/mvp/multillantas-mvp-config';

describe('Multi Llantas MVP config', () => {
  it('passes the same validation as a saved client config', () => {
    expect(() => clientConfigSchema.parse(MULTILLANTAS_MVP_CONFIG)).not.toThrow();
  });

  it('has the six criteria the client asked for', () => {
    const ids = MULTILLANTAS_MVP_CONFIG.evaluationAreas.flatMap((area) =>
      area.criteria.map((criterion) => criterion.id),
    );
    expect(ids).toEqual([
      'mercancia',
      'limpieza',
      'orden',
      'pintura',
      'material_marca',
      'manta_promociones',
    ]);
  });

  it('weights the criteria equally and leaves no area weight unassigned', () => {
    const areas = MULTILLANTAS_MVP_CONFIG.evaluationAreas;
    const areaWeight = areas.reduce((sum, area) => sum + area.weight, 0);
    expect(areaWeight).toBeCloseTo(1, 5);
    for (const area of areas) {
      const criterionWeight = area.criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
      expect(criterionWeight).toBeCloseTo(1, 5);
    }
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
