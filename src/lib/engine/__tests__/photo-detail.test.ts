import { describe, it, expect } from 'vitest';
import { attributeVerdicts } from '@/lib/engine/visit-aggregation';
import type { RawLLMResponse } from '@/types/engine';

function response(areaId: string, entries: Array<[string, 'pass' | 'fail' | 'not_visible']>): RawLLMResponse {
  return {
    areas: [
      {
        areaId,
        criteria: entries.map(([criterionId, status]) => ({
          criterionId,
          status,
          rawValue: status === 'pass' ? true : status === 'fail' ? false : null,
        })),
      },
    ],
  };
}

describe('detalle por foto', () => {
  it('una falla manda y se queda con la foto que la vio', () => {
    const verdicts = attributeVerdicts([
      response('a1', [['c1', 'pass'], ['c2', 'not_visible']]),
      response('a1', [['c1', 'fail'], ['c2', 'pass']]),
    ]);
    expect(verdicts).toEqual([
      { areaId: 'a1', criterionId: 'c1', status: 'fail', photoIndex: 2 },
      { areaId: 'a1', criterionId: 'c2', status: 'pass', photoIndex: 2 },
    ]);
  });

  it('si ninguna falla, el cumplimiento se queda con la primera foto que lo vio', () => {
    const verdicts = attributeVerdicts([
      response('a1', [['c1', 'not_visible']]),
      response('a1', [['c1', 'pass']]),
      response('a1', [['c1', 'pass']]),
    ]);
    expect(verdicts).toEqual([{ areaId: 'a1', criterionId: 'c1', status: 'pass', photoIndex: 2 }]);
  });

  it('sin veredicto, la foto es null', () => {
    const verdicts = attributeVerdicts([
      response('a1', [['c1', 'not_visible']]),
      response('a1', [['c1', 'not_visible']]),
    ]);
    expect(verdicts).toEqual([{ areaId: 'a1', criterionId: 'c1', status: 'not_visible', photoIndex: null }]);
  });

  it('junta criterios de áreas distintas sin repetirlos', () => {
    const verdicts = attributeVerdicts([
      response('a1', [['c1', 'fail']]),
      response('a2', [['c2', 'pass']]),
    ]);
    expect(verdicts).toHaveLength(2);
    expect(verdicts.map((v) => v.photoIndex)).toEqual([1, 2]);
  });
});
