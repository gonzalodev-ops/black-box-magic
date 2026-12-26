/**
 * Engine v3 — Ruteo de una visita por toma del recorrido
 *
 * El problema que resuelve: si a cada foto de la visita se le preguntan los 31
 * criterios, el modelo contesta "no se ve" a todo lo que esa foto no muestra y
 * la cobertura se queda en 15 %. La rúbrica ya dice de qué toma sale cada
 * criterio ("Foto del recorrido: Fachada de frente"), así que cada criterio se
 * pregunta solo a la foto que lo cubre.
 *
 * Cómo: antes de juzgar, se clasifica cada foto contra la lista de tomas del
 * catálogo (una llamada de visión por foto, barata). Después cada foto se juzga
 * solo contra los criterios de su toma, con el mismo motor en dos pasadas. Si
 * la visita no trajo la toma de un criterio, ese criterio queda "no se ve" y se
 * reporta como toma faltante: no es una falla del punto de venta.
 *
 * Si la clasificación falla o no reconoce la toma, la foto se juzga como antes
 * (catálogo completo), para no perder la foto.
 */

import { callChat, type ChatContentPart } from '@/lib/engine/openrouter';
import type { ClientConfig, EvaluationArea, EvaluationCriterion } from '@/types/engine';

/** Marca con la que la rúbrica nombra la toma de la que sale cada criterio. */
export const TOMA_MARKER = 'Foto del recorrido:';

/** Forma comparable de una etiqueta: sin acentos, minúsculas, espacios simples. */
export function normalizeTomaLabel(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Empareja lo que mandó la página con una etiqueta del catálogo. Acepta la
 * etiqueta exacta, su forma normalizada o el número de la toma ("7").
 */
export function matchTomaLabel(
  labels: string[],
  candidate: string | null | undefined,
  display?: Map<string, string>,
): string | null {
  if (!candidate) return null;
  const raw = candidate.trim();
  if (raw.length === 0) return null;
  const asNumber = Number(raw);
  if (Number.isInteger(asNumber) && asNumber >= 1 && asNumber <= labels.length) {
    return labels[asNumber - 1];
  }
  const wanted = normalizeTomaLabel(raw);
  const exact = labels.find((label) => normalizeTomaLabel(label) === wanted);
  if (exact) return exact;
  if (display) {
    const byName = labels.find((label) => normalizeTomaLabel(display.get(label) ?? '') === wanted);
    if (byName) return byName;
  }
  const partial = labels.find((label) => {
    const normal = normalizeTomaLabel(label);
    const name = normalizeTomaLabel(display?.get(label) ?? '');
    return normal.includes(wanted) || wanted.includes(normal) || (name.length > 0 && (name.includes(wanted) || wanted.includes(name)));
  });
  return partial ?? null;
}

/**
 * Toma de un criterio: el id que trae la configuración o, si no lo trae, el pie
 * de foto que la rúbrica nombra al final de la descripción.
 */
export function tomaLabelOf(criterion: EvaluationCriterion): string | null {
  if (criterion.toma) return criterion.toma;
  const text = criterion.description ?? '';
  const at = text.indexOf(TOMA_MARKER);
  if (at === -1) return null;
  const label = text
    .slice(at + TOMA_MARKER.length)
    .replace(/[.\s]+$/, '')
    .trim();
  return label.length > 0 ? label : null;
}

/** Criterios agrupados por toma, en el orden en que aparecen en el catálogo. */
export interface TomaIndex {
  /** Ids de las tomas distintas del catálogo, en orden. */
  labels: string[];
  /** Id de toma → nombre que lee el promotor. */
  display: Map<string, string>;
  /** `criterionId` → toma. */
  byCriterion: Map<string, string>;
  /** Toma → criterios que cubre. */
  byToma: Map<string, EvaluationCriterion[]>;
  /** `true` cuando al menos un criterio trae toma y el ruteo tiene sentido. */
  usable: boolean;
}

/** Nombre visible de una toma, para los mensajes de la página. */
export function tomaDisplayName(index: TomaIndex, id: string): string {
  return index.display.get(id) ?? id;
}

export function buildTomaIndex(
  areas: EvaluationArea[],
  display?: Map<string, string>,
): TomaIndex {
  const labels: string[] = [];
  const names = new Map<string, string>(display ?? []);
  const byCriterion = new Map<string, string>();
  const byToma = new Map<string, EvaluationCriterion[]>();

  for (const area of areas) {
    for (const criterion of area.criteria) {
      const label = tomaLabelOf(criterion);
      if (!label) continue;
      byCriterion.set(criterion.id, label);
      if (!byToma.has(label)) {
        byToma.set(label, []);
        labels.push(label);
      }
      byToma.get(label)!.push(criterion);
    }
  }

  return { labels, display: names, byCriterion, byToma, usable: labels.length > 1 };
}

/**
 * Copia de la configuración con solo los criterios de la toma pedida. Las áreas
 * que se quedan sin criterios no viajan: el motor no sabe puntuar un área vacía.
 */
export function configForToma(config: ClientConfig, label: string | null): ClientConfig {
  if (!label) return config;
  return configForTomas(config, [label]);
}

/**
 * Copia de la configuración con solo los criterios de las tomas pedidas. Es la
 * base del puntaje: se califica sobre lo que la visita cubrió, no sobre el
 * catálogo completo.
 */
export function configForTomas(config: ClientConfig, labels: Iterable<string>): ClientConfig {
  const wanted = new Set(Array.from(labels, (label) => normalizeTomaLabel(label)));
  if (wanted.size === 0) return config;
  const areas: EvaluationArea[] = [];
  for (const area of config.evaluationAreas) {
    const criteria = area.criteria.filter((criterion) => {
      const label = tomaLabelOf(criterion);
      return label !== null && wanted.has(normalizeTomaLabel(label));
    });
    if (criteria.length === 0) continue;
    areas.push({ ...area, criteria });
  }
  if (areas.length === 0) return config;
  return { ...config, evaluationAreas: areas };
}

export interface TomaClassification {
  /** Toma reconocida, o `null` cuando la foto no corresponde a ninguna. */
  label: string | null;
  /** Lo que contestó el modelo, para poder auditarlo. */
  raw: string;
  costUsd: number;
  tokens: { input: number; output: number; total: number };
}

export interface ClassifyOptions {
  apiKey: string;
  model: string;
  timeoutMs?: number;
}

/**
 * Clasifica una foto contra la lista de tomas del catálogo. Una sola pregunta
 * de visión con la lista numerada; el modelo contesta el número o NINGUNA.
 */
export async function classifyPhotoToma(
  imageBase64: string,
  mimeType: string,
  labels: string[],
  options: ClassifyOptions,
): Promise<TomaClassification> {
  if (labels.length === 0) {
    return { label: null, raw: '', costUsd: 0, tokens: { input: 0, output: 0, total: 0 } };
  }

  const list = labels.map((label, index) => `${index + 1}. ${label}`).join('\n');
  const prompt = [
    'Esta foto es de un punto de venta de llantas y viene de un recorrido con tomas fijas.',
    '¿Cuál de estas tomas es? Responde solo el número de la lista.',
    'Si la foto no corresponde a ninguna toma de la lista, responde 0.',
    '',
    list,
    '',
    'Responde en JSON: {"toma": <número>}',
  ].join('\n');

  const content: ChatContentPart[] = [
    { type: 'text', text: prompt },
    { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
  ];

  const result = await callChat({
    apiKey: options.apiKey,
    model: options.model,
    messages: [{ role: 'user', content }],
    temperature: 0,
    reasoningEffort: 'none',
    timeoutMs: options.timeoutMs ?? 30000,
  });

  const raw = result.text.trim();
  const match = raw.match(/"toma"\s*:\s*"?(\d+)"?/) ?? raw.match(/\b(\d+)\b/);
  const index = match ? Number(match[1]) : 0;
  const label = index >= 1 && index <= labels.length ? labels[index - 1] : null;

  return {
    label,
    raw: raw.slice(0, 120),
    costUsd: result.usage.costUsd ?? 0,
    tokens: { input: result.usage.input, output: result.usage.output, total: result.usage.total },
  };
}
