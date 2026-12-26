/**
 * Autovoto del paso de decisión.
 *
 * El modelo de decisión no acepta temperatura ni semilla: la misma foto puede
 * dar 39 o 26 puntos. Preguntar tres veces y quedarse con la mayoría es la
 * forma de estabilizarlo sin guardar resultados. Un empate gana `no_se_ve`,
 * porque un `no_cumple` sin mayoría es una acusación que el motor no sostiene.
 */

import { describe, expect, it } from 'vitest';
import { resolveDecisionVotes, voteOnDecisions } from '@/lib/engine/two-pass';
import type { DecisionsResult } from '@/lib/engine/openrouter';

function result(choices: string[], costUsd = 0.0006): DecisionsResult {
  return {
    answers: choices.map((choice, index) => ({ questionId: `q${index}`, choice })),
    model: 'typesafe/jev-1.16',
    processingTimeMs: 500,
    usage: { input: 6000, output: 0, total: 6000, costUsd },
  };
}

describe('voteOnDecisions', () => {
  it('se queda con la mayoría de tres', () => {
    const voted = voteOnDecisions([
      result(['cumple', 'no_cumple']),
      result(['cumple', 'no_cumple']),
      result(['no_se_ve', 'no_cumple']),
    ]);
    expect(voted.answers.map((a) => a.choice)).toEqual(['cumple', 'no_cumple']);
  });

  it('un empate se resuelve como no_se_ve', () => {
    const voted = voteOnDecisions([
      result(['cumple']),
      result(['no_cumple']),
      result(['no_se_ve']),
    ]);
    expect(voted.answers[0].choice).toBe('no_se_ve');
  });

  it('con dos corridas, el desacuerdo también es no_se_ve', () => {
    const voted = voteOnDecisions([result(['cumple']), result(['no_cumple'])]);
    expect(voted.answers[0].choice).toBe('no_se_ve');
  });

  it('suma el uso y el costo de todas las corridas', () => {
    const voted = voteOnDecisions([result(['cumple']), result(['cumple']), result(['cumple'])]);
    expect(voted.usage.input).toBe(18000);
    expect(voted.usage.costUsd).toBeCloseTo(0.0018, 6);
    expect(voted.processingTimeMs).toBe(1500);
  });

  it('con una sola corrida no cambia nada', () => {
    const single = result(['cumple', 'no_se_ve']);
    expect(voteOnDecisions([single])).toBe(single);
  });
});

describe('resolveDecisionVotes', () => {
  it('por defecto vota tres veces', () => {
    expect(resolveDecisionVotes({} as NodeJS.ProcessEnv)).toBe(3);
    expect(resolveDecisionVotes({ BBM_DECISION_VOTES: '1' } as NodeJS.ProcessEnv)).toBe(1);
    expect(resolveDecisionVotes({ BBM_DECISION_VOTES: 'abc' } as NodeJS.ProcessEnv)).toBe(3);
  });

  it('lee el número de votos y lo acota a 5', () => {
    expect(resolveDecisionVotes({ BBM_DECISION_VOTES: '3' } as NodeJS.ProcessEnv)).toBe(3);
    expect(resolveDecisionVotes({ BBM_DECISION_VOTES: '9' } as NodeJS.ProcessEnv)).toBe(5);
  });
});
