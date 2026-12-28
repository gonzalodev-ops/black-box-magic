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
  /** false cuando la foto no muestra la zona de la toma: no hay hallazgos que dar. */
  zonaOk: boolean;
  inventario: string[];
  model: string;
  processingTimeMs: number;
  costUsd: number;
}

export interface ReporteOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  /** Versión exigente del prompt de hallazgos (ruta /mvp3). */
  estricto?: boolean;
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
    '- Los nombres de marca y los textos se copian letra por letra como se leen en la foto. Si no se lee con claridad, no se nombra: es mejor omitirlo que escribir otra marca.',
    '- Sin calificar: no digas si está bien, mal, ordenado, sucio ni completo.',
    '- Nada que la foto no muestre. Si no se ve, no se menciona. No supongas lo que hay fuera de cuadro.',
    '- Cada hecho en una línea corta, en español de México.',
    '',
    'Responde SOLO con este JSON, sin markdown:',
    '{"hechos": ["<hecho>", "<hecho>"]}',
  ].join('\n');
}

export function buildFindingsPrompt(criterios: string[], estricto = false): string {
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
    ...(estricto
      ? [
          'Modo exigente: mide la zona contra el estándar de una sucursal bien operada, no contra "esto se ve aceptable".',
          'Cuenta como hallazgo todo lo que no cumple el estándar, aunque sea menor: desorden, suciedad, polvo, manchas, objetos fuera de su lugar o mal acomodados, sin etiqueta, con etiqueta ilegible, obstrucciones, equipos o anaqueles a medias, material de marca desactualizado o roto, señalización faltante o caída, uniforme incompleto.',
          'No esperes a que algo esté roto para reportarlo: si no está como debería estar, es hallazgo.',
          'No cuentes como hallazgo: la decoración de temporada (guirnaldas, adornos de fiesta) ni la forma normal de guardar el material (llantas apiladas en sus columnas, herramienta o gatos hidráulicos guardados bajo la mesa o en su gabinete, refacciones en su estante).',
          'Ordena de lo más grave a lo más leve y reporta hasta 8. Si la foto de verdad no da para tanto, reporta solo lo que la foto sostiene.',
          '',
        ]
      : []),
    'Antes que nada decide si la foto corresponde a esta toma. Si la foto no muestra la zona que pide esta toma (por ejemplo, una foto del almacén en la toma de la fachada), contesta solo {"zona_ok": false, "corregir": [], "bien": []} y nada más: no reportes hallazgos ni confirmaciones de esa zona.',
    '',
    'Reglas:',
    '- Cada punto de "corregir" y de "bien" tiene que corresponder a algo que se ve en la foto o en el inventario. Si no se ve, no se reporta.',
    '- Prohibido reportar lo que falta por no estar en el encuadre. Nada de "no se ve", "no se alcanza a ver", "no se puede evaluar".',
    '- No inventes defectos: si la foto muestra el piso limpio, no reportes basura.',
    '- En "bien" escribe solo lo que el inventario lista. No agregues marcas, nombres ni objetos que el inventario no mencione.',
    '- En "bien" solo entra lo que confirma que algo está en orden respecto de lo que se espera de esta zona: ordenado, limpio, legible, completo, surtido, identificado, señalizado, despejado, uniformado, vigente, en buen estado. Describir la escena ("hay dos personas", "se ven vehículos") no es una confirmación y no entra.',
    '- Si nombras una marca, un letrero o el nombre del negocio, tiene que aparecer escrito así en el inventario de esta foto. Si no aparece, no lo nombres.',
    '- Un objeto, un hallazgo: si dos puntos hablan del mismo objeto en la misma foto, escríbelo una sola vez, el más importante.',
    '- Escribe como se lo dirías al gerente de la sucursal: corto, concreto, sin tecnicismos y sin regañar.',
    '- Si la foto no muestra nada que corregir, deja "corregir" vacío. Nunca dejes las dos listas vacías.',
    '',
    'Responde SOLO con este JSON, sin markdown:',
    '{"zona_ok": true, "corregir": [{"titulo": "<qué está mal>", "porque": "<qué se ve>"}], "bien": ["<lo que está bien>"]}',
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

/**
 * Marcas que aparecen en estas fotos. Una marca solo se puede nombrar si el
 * inventario de esa foto la trae: si el inventario no la dice, el modelo la está
 * leyendo mal (pasó con «Dunlop» donde el letrero dice «Uniroyal»).
 */
const MARCAS = [
  'michelin',
  'bfgoodrich',
  'bf goodrich',
  'uniroyal',
  'dunlop',
  'goodyear',
  'bridgestone',
  'pirelli',
  'continental',
  'falken',
  'yokohama',
  'cooper',
  'hunter',
  'parazzini',
  'kia',
  'nissan',
  'toyota',
  'honda',
  'ford',
  'chevrolet',
  'volkswagen',
  'ram',
];

/** Las marcas que la cadena maneja. Cualquier otra es una mala lectura. */
const MARCAS_PERMITIDAS = ['michelin', 'bfgoodrich', 'bf goodrich', 'uniroyal'];

/**
 * `true` cuando el texto nombra una marca que no se puede sostener: o no es de
 * las que la cadena maneja (el modelo leyó mal el letrero), o el inventario de
 * esa foto no la trae.
 */
export function nombraMarcaFueraDelInventario(texto: string, inventario: string): boolean {
  const hay = texto.toLowerCase();
  const inv = inventario.toLowerCase();
  return MARCAS.some((marca) => {
    if (!hay.includes(marca)) return false;
    if (!MARCAS_PERMITIDAS.includes(marca)) return true;
    return !inv.includes(marca);
  });
}

function palabras(texto: string): Set<string> {
  return new Set(
    texto
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 2),
  );
}

/** Dos textos hablan de lo mismo cuando comparten la mayoría de sus palabras. */
export function mismoAsunto(a: string, b: string): boolean {
  const A = palabras(a);
  const B = palabras(b);
  if (A.size === 0 || B.size === 0) return false;
  const comunes = Array.from(A).filter((word) => B.has(word)).length;
  return comunes / Math.min(A.size, B.size) >= 0.6;
}

export function parseReporte(text: string): { corregir: Hallazgo[]; bien: string[]; zonaOk: boolean } {
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return { corregir: [], bien: [], zonaOk: true };
  }
  const container = parsed as { corregir?: unknown; bien?: unknown; zona_ok?: unknown };
  const zonaOk = container.zona_ok !== false;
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
  if (!zonaOk) return { corregir: [], bien: [], zonaOk: false };
  return { corregir: corregir.slice(0, 8), bien: bien.slice(0, 8), zonaOk: true };
}

/**
 * Una confirmación solo sirve si dice que algo quedó en orden. Describir la
 * escena ("dos personas caminan", "se ven vehículos") no le dice nada al
 * gerente y no entra.
 */
const PALABRAS_ORDEN = [
  'ordenad',
  'limpio',
  'limpia',
  'legible',
  'completo',
  'completa',
  'surtid',
  'identificad',
  'senaliz',
  'despejad',
  'uniformad',
  'vigente',
  'en buen estado',
  'sin manchas',
  'sin basura',
  'sin llantas',
  'en orden',
  'acomodad',
  'etiquetad',
  'pintad',
  'funcionando',
];

export function confirmaAlgoEnOrden(linea: string): boolean {
  const texto = linea
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return PALABRAS_ORDEN.some((palabra) => texto.includes(palabra));
}

/**
 * Deja el reporte listo para la pantalla: fuera lo que nombra marcas que el
 * inventario no trae, un solo hallazgo por objeto, y las confirmaciones
 * agrupadas y recortadas a las que de verdad le dicen algo al gerente.
 */
export function depurarReporte(
  reporte: { corregir: Hallazgo[]; bien: string[] },
  inventario: string[],
  maxCorregir = 6,
): { corregir: Hallazgo[]; bien: string[] } {
  const inv = inventario.join(' · ');
  const corregir: Hallazgo[] = [];
  for (const hallazgo of reporte.corregir) {
    const texto = `${hallazgo.titulo} ${hallazgo.porque}`;
    if (nombraMarcaFueraDelInventario(texto, inv)) continue;
    if (corregir.some((previo) => mismoAsunto(previo.titulo, hallazgo.titulo))) continue;
    corregir.push(hallazgo);
  }
  const bien: string[] = [];
  for (const linea of reporte.bien) {
    if (nombraMarcaFueraDelInventario(linea, inv)) continue;
    if (!confirmaAlgoEnOrden(linea)) continue;
    if (bien.some((previa) => mismoAsunto(previa, linea))) continue;
    bien.push(linea);
  }
  return { corregir: corregir.slice(0, maxCorregir), bien: bien.slice(0, 6) };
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
              buildFindingsPrompt(criterios, options.estricto === true),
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
  const parsed = parseReporte(findingsResult.text);
  const reporte = parsed.zonaOk
    ? depurarReporte(parsed, inventario, options.estricto === true ? 8 : 6)
    : { corregir: [], bien: [] };

  return {
    ...reporte,
    zonaOk: parsed.zonaOk,
    inventario,
    model: findingsResult.model,
    processingTimeMs: Date.now() - startedAt,
    costUsd: (inventarioResult.usage.costUsd ?? 0) + (findingsResult.usage.costUsd ?? 0),
  };
}
