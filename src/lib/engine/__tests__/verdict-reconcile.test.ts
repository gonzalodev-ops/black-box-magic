/**
 * Reconciliación entre el veredicto y la descripción.
 *
 * El defecto que arregla: el paso de decisión marcaba `no_cumple` y el de
 * descripción escribía "la foto no permite verlo". Eso le decía al cliente que
 * su sucursal falla por lo que la foto no alcanza, y es el error más caro del
 * motor. La regla es: si la descripción dice que la foto no alcanza, el
 * veredicto es `no_se_ve`.
 *
 * Los casos negativos salen de notas reales de fotos del cliente: una ausencia
 * legítima (el extintor que falta en su pared) sigue siendo falla.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDescriptionPrompt,
  descriptionSaysNoVisible,
  NO_VISIBLE_MARKER,
  runTwoPass,
  stripNoVisibleMarker,
} from '@/lib/engine/two-pass';
import { MULTILLANTAS_MVP_CONFIG } from '@/lib/engine/mvp/multillantas-mvp-config';

const AREAS = MULTILLANTAS_MVP_CONFIG.evaluationAreas;
const ALL_CRITERIA = AREAS.flatMap((area) => area.criteria.map((c) => ({ areaId: area.id, criterion: c })));

describe('descriptionSaysNoVisible', () => {
  const noVisible = [
    // Notas reales del set del cliente (25-dic).
    'La foto no permite verlo.',
    'El piso se ve oscuro en varias zonas; la foto no permite distinguir si hay manchas o suciedad.',
    'No se distingue una salida para confirmar si está bloqueada.',
    'No se observan llantas en los pasillos, la caja ni el área de espera; no se aprecia incumplimiento.',
    'Se ve un recipiente abierto con material oscuro en el piso; no se distingue el contenedor designado.',
    'Los muros visibles tienen pintura azul y amarilla; no se distinguen claramente daños o parches sin pintar.',
    'No se alcanza a ver la fecha del extintor.',
    'No es posible verificar la vigencia con esta toma.',
    // Con el prefijo explícito.
    'NO_VISIBLE: la torre está fuera de cuadro.',
    'no_visible: el gafete no se lee a esta distancia.',
  ];

  for (const line of noVisible) {
    it(`reconoce que no se ve: "${line.slice(0, 60)}"`, () => {
      expect(descriptionSaysNoVisible(line)).toBe(true);
    });
  }

  const visibleFailures = [
    'Se ve el extintor sobre la pared pero la fecha está vencida desde marzo.',
    'Hay dos llantas tiradas en el pasillo de la bodega.',
    'No se observa extintor en la pared marcada para él.',
    'El precio de la torre dice 1,850 y la etiqueta de la llanta 1,980.',
    'Se ve una mancha de aceite frente a la bahía 2.',
    'La persona viste mezclilla y playera, sin uniforme de la marca.',
    '',
    undefined,
    null,
  ];

  for (const line of visibleFailures) {
    it(`no confunde una falla visible: "${String(line).slice(0, 60)}"`, () => {
      expect(descriptionSaysNoVisible(line)).toBe(false);
    });
  }
});

describe('stripNoVisibleMarker', () => {
  it('quita el prefijo y deja el texto', () => {
    expect(stripNoVisibleMarker('NO_VISIBLE: la torre está fuera de cuadro.')).toBe(
      'la torre está fuera de cuadro.',
    );
    expect(stripNoVisibleMarker('no_visible:  el gafete no se lee')).toBe('el gafete no se lee');
    expect(stripNoVisibleMarker('Se ve el defecto.')).toBe('Se ve el defecto.');
  });
});

describe('prompt de descripción', () => {
  it('pide el prefijo cuando la foto no alcanza', () => {
    const prompt = buildDescriptionPrompt(MULTILLANTAS_MVP_CONFIG, AREAS, [
      {
        areaId: AREAS[0].id,
        criterionId: AREAS[0].criteria[0].id,
        name: AREAS[0].criteria[0].name,
        description: AREAS[0].criteria[0].description,
      },
    ]);
    expect(prompt).toContain(NO_VISIBLE_MARKER);
  });
});

function decisionsWithFailures(failing: Set<string>) {
  const answers: Record<string, unknown> = {};
  for (const { criterion } of ALL_CRITERIA) {
    answers[criterion.id] = {
      type: 'choice',
      choice: failing.has(criterion.id) ? 'no_cumple' : 'no_se_ve',
      confidence: 0.9,
    };
  }
  return {
    model: 'typesafe/jev-1.16',
    answers,
    usage: { input_tokens: 6000, output_tokens: 0, cost: 0.0006 },
  };
}

describe('runTwoPass reconcilia veredicto y descripción', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cambia a no_se_ve la falla que la descripción no puede sostener', async () => {
    const failing = new Set<string>([
      ALL_CRITERIA[0].criterion.id,
      ALL_CRITERIA[1].criterion.id,
      ALL_CRITERIA[2].criterion.id,
    ]);

    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).endsWith('/decisions')) {
        return new Response(JSON.stringify(decisionsWithFailures(failing)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const descripciones: Record<string, string> = {
        [ALL_CRITERIA[0].criterion.id]: 'Hay dos llantas tiradas en el pasillo.',
        [ALL_CRITERIA[1].criterion.id]: 'NO_VISIBLE: el rótulo está fuera de cuadro.',
        [ALL_CRITERIA[2].criterion.id]: 'La foto no permite distinguir si hay manchas.',
      };
      return new Response(
        JSON.stringify({
          model: 'openai/gpt-6-luna',
          choices: [{ message: { content: JSON.stringify({ descripciones }) } }],
          usage: { prompt_tokens: 1000, completion_tokens: 100, cost: 0.0002 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await runTwoPass('AAAA', 'image/jpeg', MULTILLANTAS_MVP_CONFIG, {
      apiKey: 'test-key',
      timeoutMs: 5000,
    });

    const byId = new Map(
      result.rawResponse.areas.flatMap((area) => area.criteria).map((c) => [c.criterionId, c]),
    );

    const realFail = byId.get(ALL_CRITERIA[0].criterion.id)!;
    expect(realFail.status).toBe('fail');
    expect(realFail.rawValue).toBe(false);
    expect(realFail.failureReason).toBe('Hay dos llantas tiradas en el pasillo.');

    for (const index of [1, 2]) {
      const flipped = byId.get(ALL_CRITERIA[index].criterion.id)!;
      expect(flipped.status).toBe('not_visible');
      expect(flipped.rawValue).toBeNull();
      expect(flipped.failureReason).toBeUndefined();
    }

    expect(result.rawResponse.summary).toContain('1 no cumplen');
  });
});
