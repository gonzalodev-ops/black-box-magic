/**
 * MVP Multi Llantas — reporte de una foto: qué hay que corregir y qué está bien
 *
 * El diseño anterior calificaba criterio por criterio ("¿se cumple X?") y lo que
 * la foto no probaba caía en "no se ve". El resultado era una lista de huecos:
 * un gerente de tienda no puede hacer nada con eso.
 *
 * Este módulo cambia la pregunta. Por cada foto:
 *
 * 1. Inventario: una pasada de visión que convierte la foto en hechos concretos
 *    (qué se ve, qué se lee, cómo está). Sin calificar nada.
 * 2. Hallazgos: una segunda pasada que, con la foto y su inventario, reporta qué
 *    está mal (con el motivo) y qué está bien. Los criterios de esa toma viajan
 *    como referencia de qué mirar, pero no se pide veredicto de cada uno.
 *
 * La regla que evita invención: todo hallazgo tiene que corresponder a algo que
 * se ve en la foto o en su inventario. Nada de "no se ve".
 */

import { callChat } from '@/lib/engine/openrouter';

export const DEFAULT_FINDINGS_MODEL = 'openai/gpt-6-luna';

export interface Hallazgo {
  /** Qué está mal, en una línea corta y en lenguaje de sucursal. */
  titulo: string;
  /** Por qué: lo que se ve en la foto que lo sostiene. */
  porque: string;
}

export interface ReporteFoto {
  corregir: Hallazgo[];
  bien: string[];
  inventario: string[];
  model: string;
  processingTimeMs: number;
  costUsd: number;
}

export interface ReporteOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
}

export function buildInventoryPrompt(): string {
  return [
    'Eres un inspector visual de puntos de venta de llantas.',
    'Recibes UNA foto. Es una toma del recorrido: la zona que se ve sí está en cuadro.',
    '',
    'Haz un inventario de lo que la foto muestra, en hechos concretos.',
    '',
    'Reglas:',
    '- Solo hechos verificables: qué equipo se ve, qué llantas y cómo están acomodadas, qué rótulos y marcas se leen (cita el texto), qué muebles hay, qué objetos están en el piso o sobre superficies, si hay personas y qué ropa traen, puertas, paredes, pisos, vehículos.',
    '- Sin calificar: no digas si está bien, mal, ordenado, sucio ni completo.',
    '- Nada que la foto no muestre. Si no se ve, no se menciona. No supongas lo que hay fuera de cuadro.',
    '- Cada hecho en una línea corta, en español de México.',
    '',
    'Responde SOLO con este JSON, sin markdown:',
    '{"hechos": ["<hecho>", "<hecho>"]}',
  ].join('\n');
}

export function buildFindingsPrompt(criterios: string[]): string {
  return [
    'Eres un inspector visual de puntos de venta de llantas. Recibes UNA foto y el inventario de lo que esa foto muestra.',
    '',
    'Reporta dos cosas:',
    '- "corregir": lo que está mal en la foto. Cada punto con un título corto (qué está mal) y el motivo (qué se ve que lo sostiene).',
    '- "bien": lo que está bien y la foto confirma, una línea cada uno.',
    '',
    ...(criterios.length > 0
      ? ['Esto es lo que se espera de esta zona del recorrido (úsalo como referencia de qué mirar, sin dar veredicto de cada punto):', ...criterios.map((c) => `- ${c}`), '']
      : []),
    'Reglas:',
    '- Cada punto de "corregir" y de "bien" tiene que corresponder a algo que se ve en la foto o en el inventario. Si no se ve, no se reporta.',
    '- Prohibido reportar lo que falta por no estar en el encuadre. Nada de "no se ve", "no se alcanza a ver", "no se puede evaluar".',
    '- No inventes defectos: si la foto muestra el piso limpio, no reportes basura.',
    '- Escribe como se lo dirías al gerente de la sucursal: corto, concreto, sin tecnicismos y sin regañar.',
    '- Si la foto no muestra nada que corregir, deja "corregir" vacío. Nunca dejes las dos listas vacías.',
    '',
    'Responde SOLO con este JSON, sin markdown:',
    '{"corregir": [{"titulo": "<qué está mal>", "porque": "<qué se ve>"}], "bien": ["<lo que está bien>"]}',
  ].join('\n');
}

export function parseInventory(text: string): string[] {
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return [];
  }
  const container = parsed as { hechos?: unknown; facts?: unknown };
  const list = container.hechos ?? container.facts;
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const line = item.replace(/\s+/g, ' ').trim();
    if (line.length === 0) continue;
    out.push(line.length > 220 ? `${line.slice(0, 217)}…` : line);
  }
  return out.slice(0, 30);
}

function cleanLine(value: unknown, max = 200): string {
  if (typeof value !== 'string') return '';
  const line = value.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export function parseReporte(text: string): { corregir: Hallazgo[]; bien: string[] } {
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return { corregir: [], bien: [] };
  }
  const container = parsed as { corregir?: unknown; bien?: unknown };
  const corregir: Hallazgo[] = [];
  if (Array.isArray(container.corregir)) {
    for (const item of container.corregir) {
      const row = item as { titulo?: unknown; porque?: unknown; motivo?: unknown };
      const titulo = cleanLine(row.titulo, 120);
      if (titulo.length === 0) continue;
      corregir.push({ titulo, porque: cleanLine(row.porque ?? row.motivo, 220) });
    }
  }
  const bien: string[] = [];
  if (Array.isArray(container.bien)) {
    for (const item of container.bien) {
      const line = cleanLine(item, 160);
      if (line.length > 0) bien.push(line);
    }
  }
  return { corregir: corregir.slice(0, 8), bien: bien.slice(0, 8) };
}

export async function runReporteFoto(
  imageBase64: string,
  mimeType: string,
  criterios: string[],
  options: ReporteOptions,
): Promise<ReporteFoto> {
  const startedAt = Date.now();
  const model = options.model ?? DEFAULT_FINDINGS_MODEL;
  const dataUrl = `data:${mimeType};base64,${imageBase64}`;
  const timeoutMs = options.timeoutMs ?? 30000;

  // 1. Inventario: la foto se convierte en hechos concretos.
  const inventarioResult = await callChat({
    apiKey: options.apiKey,
    model,
    messages: [
      {
        role: 'system',
        content:
          'Inventarias lo que una foto muestra, en hechos concretos y sin calificar. Nunca mencionas algo que la foto no muestra.',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: buildInventoryPrompt() },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
    reasoningEffort: 'none',
    maxTokens: 900,
    timeoutMs,
  });
  const inventario = parseInventory(inventarioResult.text);

  // 2. Hallazgos: con la foto y su inventario, qué corregir y qué está bien.
  const findingsResult = await callChat({
    apiKey: options.apiKey,
    model,
    messages: [
      {
        role: 'system',
        content:
          'Reportas lo que está mal y lo que está bien en una foto de un punto de venta. Solo lo que la foto muestra; nunca lo que falta por no estar en el encuadre.',
      },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: [
              buildFindingsPrompt(criterios),
              '',
              '## INVENTARIO DE ESTA FOTO',
              inventario.length > 0 ? inventario.map((hecho) => `- ${hecho}`).join('\n') : '(sin inventario)',
            ].join('\n'),
          },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
    reasoningEffort: 'none',
    maxTokens: 1200,
    timeoutMs,
  });
  const reporte = parseReporte(findingsResult.text);

  return {
    ...reporte,
    inventario,
    model: findingsResult.model,
    processingTimeMs: Date.now() - startedAt,
    costUsd: (inventarioResult.usage.costUsd ?? 0) + (findingsResult.usage.costUsd ?? 0),
  };
}
