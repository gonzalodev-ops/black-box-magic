/**
 * Engine v3 — Photo type → evaluation areas
 *
 * Every `EvaluationArea` may declare `applicableTo`: the photo types where it
 * applies (for example `['facade', 'promotional']`). A photo of a facade cannot
 * judge the shelf, so judging every photo against every area drags coverage
 * down and turns a good photo into an `inconclusive` result that asks for a
 * retake nobody needed.
 *
 * Rules (see `spec/01-engine-v3.md` → "Filtro por tipo de foto"):
 * - An area without `applicableTo`, or with an empty list, applies to every
 *   photo type. Configs saved before the field existed keep working unchanged.
 * - `all` or `*` inside `applicableTo` mean the same as omitting the field.
 * - A photo declared as `general` ("anything else" in the legacy prompt) is not
 *   filtered: an unknown kind of photo is judged against every area.
 * - When the photo does not declare a type, every area is evaluated (the
 *   behaviour before this filter existed).
 * - When no area matches the declared type, every area is evaluated too: an
 *   empty prompt is never useful, and a config whose types the engine does not
 *   know must not end up evaluating nothing.
 */

import type { EvaluationArea } from '@/types/engine';

/** Photo types the engine recognizes today (same list as the legacy prompt). */
export const PHOTO_TYPES = [
  'retail_shelf',
  'facade',
  'condition',
  'promotional',
  'equipment',
  'general',
] as const;

export type PhotoType = (typeof PHOTO_TYPES)[number];

/**
 * Photo types that never narrow the areas. `general` means "anything else", so
 * the safest reading is to evaluate everything instead of guessing.
 */
const UNFILTERED_PHOTO_TYPES = new Set<string>(['general']);

/** `Retail Shelf`, `retail-shelf`, `RETAIL_SHELF` → `retail_shelf`. */
export function normalizePhotoType(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return normalized.length > 0 ? normalized : null;
}

function declaredTypes(area: EvaluationArea): string[] {
  const raw = area.applicableTo ?? [];
  return raw
    .map((value) => normalizePhotoType(value))
    .filter((value): value is string => value !== null);
}

/**
 * True when the area applies to this photo type. `photoType` must already be
 * normalized. An area that declares no types applies everywhere.
 */
export function areaAppliesToPhotoType(area: EvaluationArea, photoType: string): boolean {
  const declared = declaredTypes(area);
  if (declared.length === 0) return true;
  if (declared.includes('all') || declared.includes('*')) return true;
  return declared.includes(photoType);
}

export type PhotoTypeSelectionReason =
  | 'no_photo_type'
  | 'general_photo_type'
  | 'filtered'
  | 'all_areas_apply'
  | 'no_match_fallback';

export interface PhotoTypeSelection {
  /** Areas to evaluate for this photo. Never empty when the config has areas. */
  areas: EvaluationArea[];
  /** Normalized declared photo type, or null when the photo did not declare one. */
  photoType: string | null;
  /** True only when at least one area was left out. */
  filtered: boolean;
  /** Ids of the areas left out (empty when nothing was filtered). */
  excludedAreaIds: string[];
  reason: PhotoTypeSelectionReason;
}

/**
 * Picks the areas to evaluate for a photo, given the type it declares.
 * Pure: no config is mutated, so callers can reuse the same config for photos
 * of different types.
 */
export function selectAreasForPhotoType(
  areas: EvaluationArea[],
  photoType?: string | null,
): PhotoTypeSelection {
  const normalized = normalizePhotoType(photoType);

  if (normalized === null) {
    return { areas, photoType: null, filtered: false, excludedAreaIds: [], reason: 'no_photo_type' };
  }

  if (UNFILTERED_PHOTO_TYPES.has(normalized)) {
    return {
      areas,
      photoType: normalized,
      filtered: false,
      excludedAreaIds: [],
      reason: 'general_photo_type',
    };
  }

  const matched = areas.filter((area) => areaAppliesToPhotoType(area, normalized));

  if (matched.length === 0) {
    return {
      areas,
      photoType: normalized,
      filtered: false,
      excludedAreaIds: [],
      reason: 'no_match_fallback',
    };
  }

  const matchedIds = new Set(matched.map((area) => area.id));
  const excludedAreaIds = areas.filter((area) => !matchedIds.has(area.id)).map((area) => area.id);

  return {
    areas: matched,
    photoType: normalized,
    filtered: excludedAreaIds.length > 0,
    excludedAreaIds,
    reason: excludedAreaIds.length > 0 ? 'filtered' : 'all_areas_apply',
  };
}
