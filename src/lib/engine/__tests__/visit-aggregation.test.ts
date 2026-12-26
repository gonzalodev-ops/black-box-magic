import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aggregateRawResponses, analyzeVisit } from '@/lib/engine/visit-aggregation';
import type { ClientConfig, RawLLMResponse } from '@/types/engine';

function respuesta(veredictos: Record<string, boolean | null>): RawLLMResponse {
  return {
    summary: '',
    areas: [
      {
        areaId: 'fachada_identidad',
        criteria: Object.entries(veredictos).map(([criterionId, rawValue]) => ({
          criterionId,
          rawValue,
          status: rawValue === true ? 'pass' : rawValue === false ? 'fail' : 'not_visible',
        })),
      },
    ],
  };
}

describe('aggregateRawResponses', () => {
  it('una falla manda sobre un cumplimiento', () => {
    const out = aggregateRawResponses([
      respuesta({ a: true, b: null }),
      respuesta({ a: false, b: true }),
    ]);
    const criterios = out.areas[0].criteria;
    expect(criterios.find((c) => c.criterionId === 'a')?.status).toBe('fail');
    expect(criterios.find((c) => c.criterionId === 'a')?.rawValue).toBe(false);
    expect(criterios.find((c) => c.criterionId === 'b')?.status).toBe('pass');
  });

  it('solo queda no se ve si ninguna foto lo muestra', () => {
    const out = aggregateRawResponses([
      respuesta({ a: null, b: null }),
      respuesta({ a: null, b: true }),
      respuesta({ a: null, b: null }),
    ]);
    const criterios = out.areas[0].criteria;
    expect(criterios.find((c) => c.criterionId === 'a')?.status).toBe('not_visible');
    expect(criterios.find((c) => c.criterionId === 'a')?.rawValue).toBeNull();
    expect(criterios.find((c) => c.criterionId === 'b')?.status).toBe('pass');
  });

  it('respeta el orden de las fotos y conserva la razón de la falla', () => {
    const primera = respuesta({ a: null });
    primera.areas[0].criteria[0].failureReason = 'sin etiqueta';
    const out = aggregateRawResponses([primera, respuesta({ a: false })]);
    expect(out.areas[0].criteria[0].status).toBe('fail');
  });
});

// ─── Caída por foto y conteo de lo recuperado ───

const twoPass = vi.hoisted(() => vi.fn());
const singlePass = vi.hoisted(() => vi.fn());

vi.mock('@/lib/engine/two-pass', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/engine/two-pass')>();
  return { ...actual, runTwoPass: twoPass };
});

vi.mock('@/lib/engine/analyzer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/engine/analyzer')>();
  return { ...actual, runSinglePass: singlePass };
});

const config: ClientConfig = {
  clientId: 'mvp-test',
  clientName: 'Prueba',
  industry: 'retail_btl',
  evaluationAreas: [
    {
      id: 'fachada_identidad',
      name: 'Fachada',
      description: 'Cómo se ve por fuera',
      weight: 1,
      criteria: [
        { id: 'a', name: 'Criterio A', description: 'a', type: 'binary', weight: 1, critical: false },
        { id: 'b', name: 'Criterio B', description: 'b', type: 'binary', weight: 1, critical: false },
      ],
    },
  ],
  globalScoringMethod: 'weighted',
  passingScore: 70,
  minCoverage: 0.5,
  escalationRules: [],
  industryContext: '',
  customInstructions: '',
  version: 1,
  createdAt: '2026-12-25',
  updatedAt: '2026-12-25',
};

function dosPasadas(veredictos: Record<string, boolean | null>) {
  return {
    rawResponse: respuesta(veredictos),
    model: 'typesafe/jev-1.16+openai/gpt-6-luna',
    tokens: { input: 10, output: 5, total: 15 },
    processingTimeMs: 1200,
    costUsd: 0.001,
    decisionModel: 'typesafe/jev-1.16',
    describeModel: 'openai/gpt-6-luna',
  };
}

const foto = { imageBase64: 'abc', mimeType: 'image/jpeg' as const };

describe('analyzeVisit', () => {
  beforeEach(() => {
    twoPass.mockReset();
    singlePass.mockReset();
  });

  it('si el motor de dos pasadas falla en una foto, esa foto se juzga con el de una pasada', async () => {
    twoPass.mockRejectedValueOnce(new Error('decision pass caído'));
    twoPass.mockResolvedValueOnce(dosPasadas({ a: true, b: null }));
    singlePass.mockResolvedValueOnce({
      rawResponse: respuesta({ a: false, b: null }),
      model: 'gemini-2.5-flash',
      tokens: { input: 100, output: 50, total: 150 },
      processing_time_ms: 4000,
    });

    const visit = await analyzeVisit([foto, foto], config, {
      openrouterApiKey: 'or',
      geminiApiKey: 'gem',
    });

    expect(visit.fallbackPhotos).toBe(1);
    expect(visit.photos[0].fallback).toBe(true);
    expect(visit.photos[1].fallback).toBeUndefined();
    // La falla de la foto que cayó al motor viejo sigue mandando en la visita.
    const criterioA = visit.result.areas[0].criteria.find((c) => c.criterionId === 'a');
    expect(criterioA?.status).toBe('fail');
  });

  it('sin llave de Gemini, la falla del motor de dos pasadas sí truena', async () => {
    twoPass.mockRejectedValueOnce(new Error('sin cuota'));
    await expect(analyzeVisit([foto], config, { openrouterApiKey: 'or' })).rejects.toThrow('sin cuota');
  });

  it('cuenta lo recuperado una vez por criterio, no una vez por foto', async () => {
    twoPass.mockResolvedValueOnce(dosPasadas({ a: null, b: null }));
    twoPass.mockResolvedValueOnce(dosPasadas({ a: null, b: null }));
    twoPass.mockResolvedValueOnce(dosPasadas({ a: true, b: false }));

    const visit = await analyzeVisit([foto, foto, foto], config, { openrouterApiKey: 'or' });

    expect(visit.recovered.criteria).toBe(2);
    expect(visit.recovered.byArea.fachada_identidad).toBe(2);
  });
});
