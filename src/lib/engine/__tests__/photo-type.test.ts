/**
 * Filtro por tipo de foto — unit tests.
 *
 * The rule under test: a photo is judged only against the areas that declare
 * that photo type, and nothing breaks when the photo or the area says nothing.
 */

import { describe, it, expect } from 'vitest';
import {
  selectAreasForPhotoType,
  normalizePhotoType,
  areaAppliesToPhotoType,
  PHOTO_TYPES,
} from '@/lib/engine/photo-type';
import type { EvaluationArea, EvaluationCriterion } from '@/types/engine';

function makeCriterion(id: string): EvaluationCriterion {
  return { id, name: id, type: 'binary', description: '', weight: 1, critical: false };
}

function makeArea(id: string, applicableTo?: string[]): EvaluationArea {
  return {
    id,
    name: `Área ${id}`,
    description: '',
    weight: 0.25,
    criteria: [makeCriterion(`${id}-c1`)],
    ...(applicableTo === undefined ? {} : { applicableTo }),
  };
}

describe('normalizePhotoType', () => {
  it('normalizes case, spaces and hyphens', () => {
    expect(normalizePhotoType('Retail Shelf')).toBe('retail_shelf');
    expect(normalizePhotoType('retail-shelf')).toBe('retail_shelf');
    expect(normalizePhotoType('  RETAIL_SHELF ')).toBe('retail_shelf');
  });

  it('returns null for missing or blank values', () => {
    expect(normalizePhotoType(undefined)).toBeNull();
    expect(normalizePhotoType(null)).toBeNull();
    expect(normalizePhotoType('')).toBeNull();
    expect(normalizePhotoType('   ')).toBeNull();
  });

  it('keeps every documented photo type stable', () => {
    for (const type of PHOTO_TYPES) {
      expect(normalizePhotoType(type)).toBe(type);
    }
  });
});

describe('areaAppliesToPhotoType', () => {
  it('applies everywhere when the area declares no types', () => {
    expect(areaAppliesToPhotoType(makeArea('a'), 'facade')).toBe(true);
    expect(areaAppliesToPhotoType(makeArea('a', []), 'facade')).toBe(true);
  });

  it('applies when the declared type matches, normalized', () => {
    expect(areaAppliesToPhotoType(makeArea('a', ['Facade']), 'facade')).toBe(true);
    expect(areaAppliesToPhotoType(makeArea('a', ['retail-shelf']), 'retail_shelf')).toBe(true);
  });

  it('does not apply when the declared types do not match', () => {
    expect(areaAppliesToPhotoType(makeArea('a', ['retail_shelf']), 'facade')).toBe(false);
  });

  it('treats "all" and "*" as every type', () => {
    expect(areaAppliesToPhotoType(makeArea('a', ['all']), 'equipment')).toBe(true);
    expect(areaAppliesToPhotoType(makeArea('a', ['*']), 'equipment')).toBe(true);
  });
});

describe('selectAreasForPhotoType', () => {
  const facadeArea = makeArea('facade-area', ['facade']);
  const shelfArea = makeArea('shelf-area', ['retail_shelf']);
  const genericArea = makeArea('generic-area');

  it('evaluates every area when the photo declares no type', () => {
    const selection = selectAreasForPhotoType([facadeArea, shelfArea, genericArea], null);

    expect(selection.areas).toHaveLength(3);
    expect(selection.photoType).toBeNull();
    expect(selection.filtered).toBe(false);
    expect(selection.reason).toBe('no_photo_type');
  });

  it('keeps only the areas for the declared type, plus the ones that apply everywhere', () => {
    const selection = selectAreasForPhotoType([facadeArea, shelfArea, genericArea], 'facade');

    expect(selection.areas.map((a) => a.id)).toEqual(['facade-area', 'generic-area']);
    expect(selection.excludedAreaIds).toEqual(['shelf-area']);
    expect(selection.filtered).toBe(true);
    expect(selection.photoType).toBe('facade');
    expect(selection.reason).toBe('filtered');
  });

  it('normalizes the declared type before matching', () => {
    const selection = selectAreasForPhotoType([facadeArea, shelfArea], 'Retail Shelf');

    expect(selection.areas.map((a) => a.id)).toEqual(['shelf-area']);
    expect(selection.photoType).toBe('retail_shelf');
  });

  it('reports no filtering when every area applies', () => {
    const selection = selectAreasForPhotoType([genericArea], 'facade');

    expect(selection.areas.map((a) => a.id)).toEqual(['generic-area']);
    expect(selection.filtered).toBe(false);
    expect(selection.reason).toBe('all_areas_apply');
  });

  it('does not filter a "general" photo: an unknown kind is judged against everything', () => {
    const selection = selectAreasForPhotoType([facadeArea, shelfArea, genericArea], 'general');

    expect(selection.areas).toHaveLength(3);
    expect(selection.filtered).toBe(false);
    expect(selection.photoType).toBe('general');
    expect(selection.reason).toBe('general_photo_type');
  });

  it('falls back to every area when no area declares the type', () => {
    const selection = selectAreasForPhotoType([facadeArea, shelfArea], 'equipment');

    expect(selection.areas.map((a) => a.id)).toEqual(['facade-area', 'shelf-area']);
    expect(selection.filtered).toBe(false);
    expect(selection.excludedAreaIds).toEqual([]);
    expect(selection.reason).toBe('no_match_fallback');
  });

  it('never returns an empty list for a non-empty config', () => {
    const selection = selectAreasForPhotoType([facadeArea], 'promotional');
    expect(selection.areas.length).toBeGreaterThan(0);
  });

  it('does not mutate the config areas', () => {
    const areas = [facadeArea, shelfArea];
    const before = areas.map((a) => a.id);
    selectAreasForPhotoType(areas, 'facade');
    expect(areas.map((a) => a.id)).toEqual(before);
  });
});
