/**
 * Engine v3 — Two-pass analysis (decision + description)
 *
 * Splits the single Gemini call into two cheaper calls:
 *
 * 1. **Decision pass** (`google/gemini-decision-1` or `-2` over OpenRouter):
 *    the photo and the whole catalog go in once, and every criterion is one
 *    typed `choice` question — `cumple` / `no_cumple` / `no_se_ve`. The model
 *    returns verdicts only, no prose.
 * 2. **Description pass** (`openai/gpt-6-luna` over OpenRouter): gets the same
 *    photo plus the verdicts and writes one line, in Spanish, only for the
 *    criteria that failed. A criterion that passed or that the photo does not
 *    show gets no text at all, so nothing is paid for lines nobody reads.
 *
 * The output is the same `RawLLMResponse` the single-pass engine produces, so
 * `scoreArea` / `calculateGlobalScore` keep deciding the numbers and the page
 * contract does not change.
 */

import {
  callChat,
  callDecisions,
  type ChatContentPart,
  type DecisionQuestion,
  type DecisionsRequest,
  type DecisionsResult,
} from '@/lib/engine/openrouter';
import { selectAreasForPhotoType } from '@/lib/engine/photo-type';
import type {
  ClientConfig,
  CriterionStatus,
  EvaluationArea,
  RawLLMResponse,
  RawLLMCriterionResult,
} from '@/types/engine';

export const DEFAULT_DECISION_MODEL = 'typesafe/jev-1.16';

/**
 * Los modelos de decisión no se comportan igual con el mismo texto. Cada
 * familia recibe su variante de prompt; se elige por el id del modelo, así que
 * cambiar de modelo es cambiar una variable de entorno.
 */
export type DecisionPromptVariant = 'gemini' | 'jev';

export function resolveDecisionVariant(model: string): DecisionPromptVariant {
  // BBM_DECISION_PROMPT manda cuando está puesto: sirve para probar otra
  // variante sin tocar código.
  const forced = (process.env.BBM_DECISION_PROMPT ?? '').trim().toLowerCase();
  if (forced === 'jev' || forced === 'gemini') return forced;
  return model.startsWith('typesafe/') ? 'jev' : 'gemini';
}
export const DEFAULT_DESCRIBE_MODEL = 'openai/gpt-6-luna';

/** Tope de votos: cada voto es una llamada completa al modelo de decisión. */
export const MAX_DECISION_VOTES = 5;

/** Cuántos votos pide el motor. `BBM_DECISION_VOTES`, entre 1 y 5; default 1. */
export const DEFAULT_DECISION_VOTES = 1;

export function resolveDecisionVotes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env.BBM_DECISION_VOTES ?? '').trim();
  // Sin variable no se vota: el autovoto no estabilizó el puntaje y lo sesga
  // hacia arriba (medido el 25-dic), así que queda apagado por defecto.
  if (raw === '') return DEFAULT_DECISION_VOTES;
  const votes = Number(raw);
  if (!Number.isFinite(votes) || votes < 1) return DEFAULT_DECISION_VOTES;
  return Math.min(MAX_DECISION_VOTES, Math.floor(votes));
}

/**
 * Mayoría por criterio sobre varias corridas del paso de decisión.
 *
 * Un empate se resuelve como `no_se_ve`: es el lado prudente, porque un
 * `no_cumple` sin mayoría es una acusación que el propio motor no sostiene. El
 * uso y el costo se suman, que es lo que realmente se pagó.
 */
export function voteOnDecisions(results: DecisionsResult[]): DecisionsResult {
  if (results.length === 0) throw new Error('voteOnDecisions necesita al menos una corrida');
  if (results.length === 1) return results[0];

  const first = results[0];
  const byQuestion = new Map<string, string | null>();
  for (const answer of first.answers) {
    const counts = new Map<string, number>();
    for (const result of results) {
      const vote = result.answers.find((a) => a.questionId === answer.questionId)?.choice ?? null;
      const key = vote ?? 'no_se_ve';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let winner: string | null = null;
    let winnerCount = 0;
    let tied = false;
    for (const [choice, count] of Array.from(counts)) {
      if (count > winnerCount) {
        winner = choice;
        winnerCount = count;
        tied = false;
      } else if (count === winnerCount) {
        tied = true;
      }
    }
    byQuestion.set(answer.questionId, tied ? 'no_se_ve' : winner);
  }

  return {
    answers: first.answers.map((answer) => ({
      ...answer,
      choice: byQuestion.get(answer.questionId) ?? 'no_se_ve',
    })),
    model: first.model,
    processingTimeMs: results.reduce((sum, r) => sum + r.processingTimeMs, 0),
    usage: results.reduce(
      (sum, r) => ({
        input: sum.input + r.usage.input,
        output: sum.output + r.usage.output,
        total: sum.total + r.usage.total,
        costUsd: (sum.costUsd ?? 0) + (r.usage.costUsd ?? 0),
      }),
      { input: 0, output: 0, total: 0, costUsd: 0 as number | undefined },
    ),
  };
}

/** Verdict wording sent to the decision model, per question. */
const VERDICT_CRITERIA: Record<string, string> = {
  cumple: 'La foto muestra evidencia clara de que el criterio SÍ se cumple.',
  no_cumple: 'La foto muestra evidencia clara de que el criterio NO se cumple.',
  no_se_ve:
    'La foto no permite juzgar el criterio: está fuera de cuadro, tapado, borroso, muy lejos, oscuro o recortado. No es una falla.',
};

export interface TwoPassOptions {
  /** Declared photo type; filters the areas the photo is judged against. */
  photoType?: string | null;
  apiKey: string;
  decisionModel?: string;
  describeModel?: string;
  /** `none` turns reasoning off for the description pass. Default `none`. */
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
  timeoutMs?: number;
  /**
   * Cuántas veces se le pregunta lo mismo al modelo de decisión. Con más de 1
   * se queda la mayoría por criterio y un empate se resuelve como `no_se_ve`.
   * El modelo de decisión no acepta temperatura ni semilla, así que votar es la
   * forma de estabilizar el veredicto. Default: `BBM_DECISION_VOTES` o 1.
   */
  decisionVotes?: number;
}

export interface TwoPassResult {
  rawResponse: RawLLMResponse;
  model: string;
  tokens: { input: number; output: number; total: number };
  processingTimeMs: number;
  /** Exact credits charged by OpenRouter, when reported. */
  costUsd: number;
  decisionModel: string;
  describeModel: string;
  /** `true` cuando la foto se juzgó con el motor de una pasada por una falla del de dos. */
  fallback?: boolean;
  /** Hechos concretos que el inventario reconoció en la foto. Vacío si el inventario falló. */
  inventory?: string[];
}

// ─── Catalog text (shared input) ───

/**
 * The catalog goes in once, as `state`, for the whole request: repeating it
 * inside each of the 64 questions would multiply the input tokens.
 */
export function buildCatalogState(
  areas: EvaluationArea[],
  variant: DecisionPromptVariant = 'gemini',
): string {
  const rules =
    variant === 'jev'
      ? [
          'Vas a juzgar una foto de un punto de venta contra un catálogo de criterios.',
          '',
          'Cada criterio recibe uno de tres veredictos:',
          '- `cumple`: el objeto o la zona del criterio está en cuadro y se ve en orden.',
          '- `no_cumple`: el objeto o la zona del criterio está en cuadro y el defecto se ve, o el objeto debería estar ahí y no está.',
          '- `no_se_ve`: el objeto o la zona del criterio no está en cuadro, no se distingue o no se puede juzgar. No es una falla.',
          '',
          'Cómo decidir, en este orden:',
          '1. Primero identifica qué zonas del local aparecen en la foto: fachada, piso de venta, mostrador y caja, taller y bahías, bodega, área de espera, baño, estacionamiento.',
          '2. Un criterio solo puede ser `cumple` o `no_cumple` si su objeto está dentro de una de esas zonas. Si su zona no aparece, es `no_se_ve`.',
          '3. No traslades lo que ves en una zona a otra. Desorden en el piso de venta no es falla de la bodega, del taller ni de la fachada.',
          '4. Si la zona aparece pero el objeto del criterio no se distingue, es `no_se_ve`. Solo es `no_cumple` por ausencia cuando el criterio pide que ese objeto esté ahí y el lugar donde va está completo en cuadro (el extintor en su pared, el precio en la torre); si el lugar podría estar en otra pared o en otra torre fuera de cuadro, es `no_se_ve`.',
          '5. Un criterio que pide un dato que la foto no puede dar (sistema, visita, set completo de fotos, metadato de la captura) es `no_se_ve` siempre.',
          '6. Juzga cada criterio por separado y con la evidencia de su objeto, no por el ambiente general.',
          '7. Antes de responder `no_cumple`, confirma que el objeto del criterio está en cuadro. Si no lo ves, la respuesta es `no_se_ve`. Una falla sin objeto visible es una invención y es el peor error posible en este trabajo.',
          '8. Si el criterio habla de una torre, un mueble, una pared o una bahía concreta, juzga solo la que está en cuadro; no supongas cómo están las demás.',
          '9. Si dudas entre `no_cumple` y `no_se_ve`, responde `no_se_ve`. Un `no_cumple` exige que puedas describir el defecto con lo que se ve en la foto, no con lo que supones ni con lo que falta ver.',
          '',
          'No confundas objetos parecidos:',
          '- La etiqueta de medida de la llanta (205/55 R16) no es un precio. Un precio es un importe en pesos.',
          '- La manta de campaña es el vinil promocional del mes; el POP son carteles y pósters en pared o mostrador; la manta de promociones es la lona de promociones de la tienda.',
          '- "POP presente" es que exista material de la campaña; "POP bien instalado" es que esté plano, derecho y completo.',
          '- Una torre con etiqueta de marca y medida no prueba que el precio esté exhibido.',
          '## CATÁLOGO',
        ]
      : [
          'Vas a juzgar una foto de un punto de venta contra un catálogo de criterios.',
          '',
          'Cada criterio se juzga con uno de tres veredictos:',
          '- `cumple`: la foto muestra evidencia clara de que se cumple.',
          '- `no_cumple`: la foto muestra el defecto con claridad. Exige ver el problema: la falta de evidencia NO es un no_cumple.',
          '- `no_se_ve`: la foto no muestra la zona u objeto del criterio, o no permite juzgarlo (fuera de cuadro, tapado, borroso, oscuro, recortado). No es una falla.',
          '',
          'Regla que manda sobre las demás: una foto de un punto de venta solo cubre una parte del local. Si el criterio habla de algo que esta foto no muestra —otra zona, otro mueble, otra pared, el personal, un documento—, el veredicto es `no_se_ve`, aunque en la foto se vea desorden o suciedad en otra parte.',
          '',
          'No adivines y no castigues por lo que no se ve: `no_cumple` solo cuando el defecto está a la vista.',
          '',
          'Si dudas entre `no_cumple` y `no_se_ve`, responde `no_se_ve`.',
          '',
          '## CATÁLOGO',
        ];

  const lines: string[] = rules;

  areas.forEach((area, areaIndex) => {
    lines.push('', `${areaIndex + 1}. ${area.name}`, `   ${area.description}`);
    area.criteria.forEach((criterion, criterionIndex) => {
      const critical = criterion.critical ? ' [CRÍTICO]' : '';
      lines.push(
        `   ${areaIndex + 1}.${criterionIndex + 1} ${criterion.name}${critical}: ${criterion.description}`,
      );
    });
  });

  return lines.join('\n');
}

/** One `choice` question per criterion, keyed by criterion id. */
export const INVENTORY_RULE =
  'El INVENTARIO lista lo que esta foto muestra, y esta foto es la toma del recorrido: su zona está en cuadro, así que no respondas no_se_ve porque la zona esté fuera de cuadro. Decide así: si un hecho del inventario muestra el objeto o la zona del criterio y ningún hecho muestra el defecto que el criterio describe, cumple; si un hecho muestra el defecto, no_cumple; responde no_se_ve solo cuando el objeto del criterio no aparece ni en el inventario ni en la foto.';

export function buildDecisionQuestions(
  areas: EvaluationArea[],
  variant: DecisionPromptVariant = 'gemini',
  hasInventory = false,
): DecisionQuestion[] {
  return areas.flatMap((area) =>
    area.criteria.map((criterion) => ({
      id: criterion.id,
      instructions:
        variant === 'jev'
          ? `¿Se cumple "${criterion.name}" (${area.name})? ${criterion.description} Si no se ve en la foto, no_se_ve.${hasInventory ? ` ${INVENTORY_RULE}` : ''}`
          : `En la foto del punto de venta, ¿se cumple el criterio "${criterion.name}" del área "${area.name}"? ${criterion.description} Si la foto no muestra lo necesario para juzgarlo, responde no_se_ve.${hasInventory ? ` ${INVENTORY_RULE}` : ''}`,
      criteria: VERDICT_CRITERIA,
    })),
  );
}

const CHOICE_TO_STATUS: Record<string, CriterionStatus> = {
  cumple: 'pass',
  no_cumple: 'fail',
  no_se_ve: 'not_visible',
};

/** `true` / `false` / `null`, matching what the single-pass parser produces. */
const STATUS_TO_RAW_VALUE: Record<CriterionStatus, boolean | null> = {
  pass: true,
  fail: false,
  not_visible: null,
};

export function normalizeChoice(choice: string | null): CriterionStatus {
  if (!choice) return 'not_visible';
  const token = choice.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return CHOICE_TO_STATUS[token] ?? 'not_visible';
}

// ─── Description pass ───

export function buildDescriptionPrompt(
  config: ClientConfig,
  areas: EvaluationArea[],
  failures: Array<{ areaId: string; criterionId: string; name: string; description: string }>,
): string {
  const lines = [
    'Eres un inspector visual de puntos de venta. Recibes una foto y la lista de criterios que NO se cumplen en ella.',
    '',
    'Para cada criterio escribe UNA sola línea en español (Latinoamérica), máximo 20 palabras, que diga qué se ve en la foto y por qué no cumple.',
    '',
    'Reglas:',
    '- Describe solo lo que se ve en la foto. No inventes objetos, olores, medidas ni causas que la foto no muestre.',
    '- No repitas el nombre del criterio ni empieces con "El criterio". Ve directo a lo que se ve.',
    '- Si al mirar la foto NO puedes afirmar que la falla existe (no se distingue, está fuera de cuadro, tapada, oscura o sin resolución suficiente), no inventes el defecto: escribe la línea empezando con "NO_VISIBLE:" y di qué falta ver. El motor usa ese prefijo para no marcar la falla.',
    '- Usa "NO_VISIBLE:" solo cuando la foto no alcanza. Si el defecto sí se ve, descríbelo sin el prefijo.',
    '- Nada de recomendaciones ni de pasos a seguir.',
    '',
    `Cliente: ${config.clientName}.`,
    '',
    'Criterios que no cumplen:',
  ];

  for (const failure of failures) {
    const area = areas.find((a) => a.id === failure.areaId);
    lines.push(
      `- id: ${failure.criterionId} | área: ${area?.name ?? failure.areaId} | criterio: ${failure.name} | qué pide: ${failure.description}`,
    );
  }

  lines.push(
    '',
    'Responde SOLO con este JSON, sin markdown:',
    '{"descripciones": {"<id>": "<una línea>"}}',
  );

  return lines.join('\n');
}

/**
 * Prefijo con el que el paso de descripción avisa que la foto no permite
 * afirmar la falla. Cuando aparece, el veredicto se corrige a `no_se_ve`: no se
 * castiga a la sucursal por lo que la foto no alcanza a mostrar.
 */
export const NO_VISIBLE_MARKER = 'NO_VISIBLE:';

/**
 * Frases con las que una descripción dice que la foto no alcanza. Es la red de
 * respaldo para cuando el modelo no usa el prefijo: solo cubre frases sobre la
 * capacidad de la foto, no la ausencia legítima de algo que debería estar ahí
 * (un extintor que falta en su pared sigue siendo una falla).
 */
const NO_VISIBLE_PATTERNS: RegExp[] = [
  /no (?:se )?(?:permite|alcanza|logra) (?:ver|distinguir|determinar|verificar|juzgar|confirmar)/,
  /no es posible (?:ver|distinguir|determinar|verificar|confirmar)/,
  /no se puede (?:ver|distinguir|determinar|verificar|juzgar|confirmar|saber)/,
  /no se distinguen? (?:si|con claridad|claramente|bien|una|el|la|los|las|qu\u00e9)/,
  /no se aprecia (?:si|con claridad|claramente|bien|incumplimiento|ninguna falla|ninguna irregularidad|problema)/,
  /no se observa (?:incumplimiento|ninguna falla|ninguna irregularidad|ning\u00fan problema)/,
  /la foto no (?:muestra|permite|alcanza|da)/,
  /no se alcanza a (?:ver|distinguir|determinar|leer|confirmar)/,
  /no alcanza (?:a verse|para (?:ver|juzgar|determinar|verificar))/,
];

/** `true` cuando la descripción dice que la foto no permite afirmar la falla. */
export function descriptionSaysNoVisible(line: string | undefined | null): boolean {
  if (!line) return false;
  const text = line.trim();
  if (text.toUpperCase().startsWith(NO_VISIBLE_MARKER)) return true;
  const normalized = text.toLowerCase();
  return NO_VISIBLE_PATTERNS.some((pattern) => pattern.test(normalized));
}

/** Quita el prefijo del texto que se muestra en la página. */
export function stripNoVisibleMarker(line: string): string {
  return line.replace(new RegExp(`^\\s*${NO_VISIBLE_MARKER}\\s*`, 'i'), '').trim();
}

export function parseDescriptions(text: string): Record<string, string> {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return {};
  }

  const container = parsed as { descripciones?: unknown; descriptions?: unknown };
  const map = (container.descripciones ?? container.descriptions) as
    | Record<string, unknown>
    | undefined;
  if (!map || typeof map !== 'object') return {};

  const out: Record<string, string> = {};
  for (const [id, value] of Object.entries(map)) {
    if (typeof value !== 'string') continue;
    const line = value.replace(/\s+/g, ' ').trim();
    if (line.length === 0) continue;
    out[id] = line.length > 240 ? `${line.slice(0, 237)}…` : line;
  }
  return out;
}

// ─── Inventory pass ───

/**
 * Inventario: antes de calificar, la foto se convierte en una lista de hechos
 * concretos. Los criterios se califican contra esos hechos, así "no se ve"
 * significa "no está en lo que la foto muestra" y no "no me atrevo".
 */
export function buildInventoryPrompt(
  criteria: ReadonlyArray<{ name: string; description?: string }> = [],
): string {
  const lista = criteria.map((criterion, index) => `${index + 1}. ${criterion.name}`).join('\n');
  return [
    'Eres un inspector visual de puntos de venta de llantas.',
    'Recibes UNA foto. Es una toma del recorrido: la zona que se ve sí está en cuadro.',
    'Antes de calificar nada, haz un inventario de lo que la foto muestra.',
    ...(lista
      ? [
          '',
          'Estos son los criterios que se van a calificar con esta foto:',
          lista,
          '',
          'Para cada criterio de esa lista, escribe al menos un hecho de la foto que lo toque. Si el objeto del criterio no aparece en la foto, escribe exactamente "No se ve: <nombre del criterio>".',
        ]
      : []),
    '',
    'Reglas:',
    '- Solo hechos concretos y verificables: qué equipo se ve, qué llantas y cómo están acomodadas, qué rótulos y marcas se leen (cita el texto que se lee), qué muebles y mostradores hay, qué papeles u objetos están en el piso o sobre superficies, si hay personas y qué ropa traen, puertas, paredes, pisos, vehículos.',
    '- Sin calificar: no digas si está bien, mal, ordenado, sucio ni completo.',
    '- Nada que la foto no muestre. Si no se ve, no se menciona. No supongas lo que hay fuera de cuadro.',
    '- Cada hecho en una línea corta, en español de Latinoamérica.',
    '',
    'Responde SOLO con este JSON, sin markdown:',
    '{"hechos": ["<hecho>", "<hecho>"]}',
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
    out.push(line.length > 200 ? `${line.slice(0, 197)}…` : line);
  }
  return out.slice(0, 24);
}

// ─── Orchestration ───

export async function runTwoPass(
  imageBase64: string,
  mimeType: string,
  config: ClientConfig,
  options: TwoPassOptions,
): Promise<TwoPassResult> {
  const startedAt = Date.now();
  const decisionModel = options.decisionModel ?? DEFAULT_DECISION_MODEL;
  const variant = resolveDecisionVariant(decisionModel);
  const describeModel = options.describeModel ?? DEFAULT_DESCRIBE_MODEL;
  const timeoutMs = options.timeoutMs ?? 45000;

  const selection = selectAreasForPhotoType(config.evaluationAreas, options.photoType);
  const dataUrl = `data:${mimeType};base64,${imageBase64}`;

  // 0. Inventory pass — la foto se convierte en hechos concretos antes de
  // calificar. Si falla, se sigue como antes (sin inventario).
  let inventory: string[] = [];
  let inventoryUsage = { input: 0, output: 0, total: 0, costUsd: 0 };
  try {
    const inventoryResult = await callChat({
      apiKey: options.apiKey,
      model: describeModel,
      messages: [
        {
          role: 'system',
          content:
            'Inventarias lo que una foto muestra, en hechos concretos y sin calificar. Nunca mencionas algo que la foto no muestra.',
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: buildInventoryPrompt(
                selection.areas.flatMap((area) =>
                  area.criteria.map((criterion) => ({
                    name: criterion.name,
                    description: criterion.description,
                  })),
                ),
              ),
            },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
      reasoningEffort: options.reasoningEffort ?? 'none',
      maxTokens: 1200,
      timeoutMs,
    });
    inventory = parseInventory(inventoryResult.text);
    inventoryUsage = {
      input: inventoryResult.usage.input,
      output: inventoryResult.usage.output,
      total: inventoryResult.usage.total,
      costUsd: inventoryResult.usage.costUsd ?? 0,
    };
  } catch (error) {
    console.error('Two-pass inventory failed:', error instanceof Error ? error.message : error);
    inventory = [];
  }

  // 1. Decision pass — verdicts only. Con autovoto se pregunta varias veces y
  // se queda la mayoría por criterio. Con inventario, el estado lleva los
  // hechos de la foto y las preguntas piden calificar contra ellos.
  const votes = Math.min(MAX_DECISION_VOTES, Math.max(1, options.decisionVotes ?? resolveDecisionVotes()));
  const catalogState =
    inventory.length > 0
      ? `${buildCatalogState(selection.areas, variant)}\n\n## INVENTARIO DE LA FOTO\n${inventory
          .map((fact) => `- ${fact}`)
          .join('\n')}`
      : buildCatalogState(selection.areas, variant);
  const decisionRequest: DecisionsRequest = {
    apiKey: options.apiKey,
    model: decisionModel,
    // The catalog travels as a plain string part, the shape the Decisions API
    // documents for inline state.
    state: [catalogState, { type: 'image_url', image_url: { url: dataUrl } }],
    questions: buildDecisionQuestions(selection.areas, variant, inventory.length > 0),
    timeoutMs,
  };
  const decision =
    votes === 1
      ? await callDecisions(decisionRequest)
      : voteOnDecisions(await Promise.all(Array.from({ length: votes }, () => callDecisions(decisionRequest))));

  const byCriterion = new Map(decision.answers.map((answer) => [answer.questionId, answer]));

  const areaEntries = selection.areas.map((area) => ({
    areaId: area.id,
    criteria: area.criteria.map((criterion) => {
      const answer = byCriterion.get(criterion.id);
      const status = normalizeChoice(answer?.choice ?? null);
      const result: RawLLMCriterionResult = {
        criterionId: criterion.id,
        rawValue: STATUS_TO_RAW_VALUE[status],
        status,
      };
      return result;
    }),
  }));

  // 2. Description pass — only what failed.
  const failures = selection.areas.flatMap((area) =>
    area.criteria
      .filter((criterion) => {
        const answer = byCriterion.get(criterion.id);
        return normalizeChoice(answer?.choice ?? null) === 'fail';
      })
      .map((criterion) => ({
        areaId: area.id,
        criterionId: criterion.id,
        name: criterion.name,
        description: criterion.description,
      })),
  );

  let describeUsage = { input: 0, output: 0, total: 0, costUsd: 0 };
  let describeModelUsed = describeModel;

  if (failures.length > 0) {
    const content: ChatContentPart[] = [
      { type: 'text', text: buildDescriptionPrompt(config, selection.areas, failures) },
      { type: 'image_url', image_url: { url: dataUrl } },
    ];

    try {
      const description = await callChat({
        apiKey: options.apiKey,
        model: describeModel,
        messages: [
          {
            role: 'system',
            content:
              'Escribes descripciones cortas de hallazgos en fotos de puntos de venta. Nunca describes algo que la foto no muestra. Si la foto no permite afirmar la falla, empieza la línea con "NO_VISIBLE:" y di qué falta ver.',
          },
          { role: 'user', content },
        ],
        reasoningEffort: options.reasoningEffort ?? 'none',
        maxTokens: 1200,
        timeoutMs,
      });

      describeModelUsed = description.model;
      describeUsage = {
        input: description.usage.input,
        output: description.usage.output,
        total: description.usage.total,
        costUsd: description.usage.costUsd ?? 0,
      };

      const descriptions = parseDescriptions(description.text);
      for (const areaEntry of areaEntries) {
        for (const criterion of areaEntry.criteria) {
          if (criterion.status !== 'fail') continue;
          const text = descriptions[criterion.criterionId];
          if (!text) continue;
          // La descripción manda sobre el veredicto cuando dice que la foto no
          // alcanza: una falla que el propio motor no puede sostener es una
          // invención contra la sucursal.
          if (descriptionSaysNoVisible(text)) {
            criterion.status = 'not_visible';
            criterion.rawValue = null;
            continue;
          }
          criterion.failureReason = stripNoVisibleMarker(text);
        }
      }
    } catch (error) {
      // The verdicts are the product; a missing description must not throw
      // them away. The route logs it and the page shows the criterion with no
      // explanation.
      console.error(
        'Two-pass description failed:',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  const counts = countStatuses(areaEntries);

  return {
    rawResponse: {
      photoType: options.photoType ?? undefined,
      summary: buildSummary(counts, areaEntries, selection.areas),
      areas: areaEntries,
    },
    model: `${decisionModel}+${describeModelUsed}`,
    inventory,
    tokens: {
      input: decision.usage.input + describeUsage.input + inventoryUsage.input,
      output: decision.usage.output + describeUsage.output + inventoryUsage.output,
      total: decision.usage.total + describeUsage.total + inventoryUsage.total,
    },
    processingTimeMs: Date.now() - startedAt,
    costUsd: (decision.usage.costUsd ?? 0) + (describeUsage.costUsd ?? 0) + inventoryUsage.costUsd,
    decisionModel,
    describeModel: describeModelUsed,
  };
}

function countStatuses(
  areas: Array<{ criteria: RawLLMCriterionResult[] }>,
): Record<CriterionStatus, number> {
  const counts: Record<CriterionStatus, number> = { pass: 0, fail: 0, not_visible: 0 };
  for (const area of areas) {
    for (const criterion of area.criteria) {
      counts[criterion.status ?? 'not_visible'] += 1;
    }
  }
  return counts;
}

function buildSummary(
  counts: Record<CriterionStatus, number>,
  areas: Array<{ criteria: RawLLMCriterionResult[] }>,
  selection: EvaluationArea[],
): string {
  const total = areas.reduce((sum, area) => sum + area.criteria.length, 0);
  const parts = [
    `Se evaluaron ${total} criterios de ${selection.length} áreas: ${counts.pass} cumplen, ${counts.fail} no cumplen y ${counts.not_visible} no se ven en la foto.`,
  ];
  if (counts.not_visible > 0) {
    parts.push('Los criterios que no se ven no cuentan ni a favor ni en contra; la foto tendría que repetirse para juzgarlos.');
  }
  return parts.join(' ');
}
