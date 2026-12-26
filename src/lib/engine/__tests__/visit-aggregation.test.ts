import { describe, expect, it } from 'vitest';
import { aggregateRawResponses } from '@/lib/engine/visit-aggregation';
import type { RawLLMResponse } from '@/types/engine';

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
