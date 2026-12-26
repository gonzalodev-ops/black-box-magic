/**
 * Two-pass engine — unit tests (fetch mocked, no network).
 *
 * The contract that matters: the decision pass must land in the same
 * `RawLLMResponse` shape the single-pass parser produces (`rawValue` true /
 * false / null), because `scoreArea` reads `rawValue` and treats a criterion
 * without one as "no se ve". A wrong mapping would silently turn every verdict
 * into "not visible" and every photo into a retake.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCatalogState,
  buildDecisionQuestions,
  resolveDecisionVariant,
  runTwoPass,
} from '@/lib/engine/two-pass';
import { resolveEngineMode } from '@/lib/engine/analyzer';
import { MULTILLANTAS_MVP_CONFIG } from '@/lib/engine/mvp/multillantas-mvp-config';

const AREAS = MULTILLANTAS_MVP_CONFIG.evaluationAreas;
const ALL_CRITERIA = AREAS.flatMap((area) => area.criteria.map((c) => ({ areaId: area.id, criterion: c })));

function decisionsResponse(choiceFor: (criterionId: string) => string) {
  const answers: Record<string, unknown> = {};
  for (const { criterion } of ALL_CRITERIA) {
    answers[criterion.id] = { type: 'choice', choice: choiceFor(criterion.id), confidence: 0.9 };
  }
  return {
    model: 'google/gemini-decision-1',
    answers,
    usage: { input_tokens: 6000, output_tokens: 0, cost: 0.0006 },
  };
}

describe('two-pass catalog and questions', () => {
  it('puts every criterion in the shared catalog exactly once', () => {
    // El catálogo lleva una línea por criterio; el nombre puede repetirse
    // dentro de la descripción cuando el pie de foto del recorrido se llama
    // igual, así que se cuenta solo el encabezado de la línea.
    const lines = buildCatalogState(AREAS).split('\n');
    for (const { criterion } of ALL_CRITERIA) {
      const critical = criterion.critical ? ' [CRÍTICO]' : '';
      const header = ` ${criterion.name}${critical}: `;
      const occurrences = lines.filter((line) => line.includes(header)).length;
      expect(occurrences, criterion.name).toBe(1);
    }
  });

  it('asks one question per criterion', () => {
    const questions = buildDecisionQuestions(AREAS);
    expect(questions).toHaveLength(ALL_CRITERIA.length);
    expect(new Set(questions.map((q) => q.id)).size).toBe(ALL_CRITERIA.length);
    expect(questions[0].criteria).toHaveProperty('cumple');
    expect(questions[0].criteria).toHaveProperty('no_cumple');
    expect(questions[0].criteria).toHaveProperty('no_se_ve');
  });
});

describe('runTwoPass', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps choices to status and rawValue, and writes only the failures', async () => {
    const failing = new Set<string>();
    ALL_CRITERIA.forEach(({ criterion }, index) => {
      if (index % 7 === 0) failing.add(criterion.id);
    });

    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).endsWith('/decisions')) {
        return new Response(
          JSON.stringify(
            decisionsResponse((id) => {
              if (failing.has(id)) return 'no_cumple';
              return id.endsWith('0') ? 'no_se_ve' : 'cumple';
            }),
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      const body = JSON.parse(String(init.body));
      // The description prompt must name exactly the failed criteria.
      const prompt: string = body.messages[1].content[0].text;
      for (const id of Array.from(failing)) expect(prompt).toContain(`id: ${id}`);
      const descripciones: Record<string, string> = {};
      for (const id of Array.from(failing)) descripciones[id] = `Se ve el defecto del criterio ${id}.`;
      return new Response(
        JSON.stringify({
          model: 'openai/gpt-6-luna',
          choices: [{ message: { content: JSON.stringify({ descripciones }) } }],
          usage: { prompt_tokens: 1200, completion_tokens: 120, cost: 0.0002 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await runTwoPass('AAAA', 'image/jpeg', MULTILLANTAS_MVP_CONFIG, {
      apiKey: 'test-key',
      timeoutMs: 5000,
    });

    const criteria = result.rawResponse.areas.flatMap((area) => area.criteria);
    expect(criteria).toHaveLength(ALL_CRITERIA.length);

    for (const criterion of criteria) {
      if (failing.has(criterion.criterionId)) {
        expect(criterion.status).toBe('fail');
        expect(criterion.rawValue).toBe(false);
        expect(criterion.failureReason).toBeTruthy();
      } else if (criterion.status === 'not_visible') {
        expect(criterion.rawValue).toBeNull();
        expect(criterion.failureReason).toBeUndefined();
      } else {
        expect(criterion.status).toBe('pass');
        expect(criterion.rawValue).toBe(true);
        expect(criterion.failureReason).toBeUndefined();
      }
    }

    // Both calls' usage is added up.
    expect(result.tokens.input).toBe(7200);
    expect(result.tokens.output).toBe(120);
    expect(result.costUsd).toBeCloseTo(0.0008, 6);
    expect(result.rawResponse.summary).toContain(`${failing.size} no cumplen`);
  });

  it('keeps the verdicts when the description pass fails', async () => {
    let call = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        call += 1;
        if (String(url).endsWith('/decisions')) {
          return new Response(JSON.stringify(decisionsResponse(() => 'no_cumple')), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('upstream down', { status: 500 });
      }),
    );

    const result = await runTwoPass('AAAA', 'image/jpeg', MULTILLANTAS_MVP_CONFIG, {
      apiKey: 'test-key',
      timeoutMs: 5000,
    });

    const criteria = result.rawResponse.areas.flatMap((area) => area.criteria);
    expect(criteria.every((c) => c.status === 'fail')).toBe(true);
    expect(criteria.every((c) => c.failureReason === undefined)).toBe(true);
    expect(call).toBeGreaterThan(1);
  });

  it('throws when the decision pass cannot answer, so the caller can fall back', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 400 })),
    );

    await expect(
      runTwoPass('AAAA', 'image/jpeg', MULTILLANTAS_MVP_CONFIG, { apiKey: 'test-key', timeoutMs: 2000 }),
    ).rejects.toThrow(/OpenRouter API error \(400\)/);
  });
});

describe('resolveDecisionVariant', () => {
  it('elige la variante por familia de modelo y deja forzarla por entorno', () => {
    const original = process.env.BBM_DECISION_PROMPT;
    delete process.env.BBM_DECISION_PROMPT;
    expect(resolveDecisionVariant('typesafe/jev-1.16')).toBe('jev');
    expect(resolveDecisionVariant('google/gemini-decision-2')).toBe('gemini');
    process.env.BBM_DECISION_PROMPT = 'gemini';
    expect(resolveDecisionVariant('typesafe/jev-1.16')).toBe('gemini');
    if (original === undefined) delete process.env.BBM_DECISION_PROMPT;
    else process.env.BBM_DECISION_PROMPT = original;
  });
});

describe('resolveEngineMode', () => {
  it('stays on the single pass unless two-pass is asked for and a key exists', () => {
    expect(resolveEngineMode({} as unknown as NodeJS.ProcessEnv)).toBe('single');
    expect(resolveEngineMode({ BBM_ENGINE_MODE: 'two-pass' } as unknown as NodeJS.ProcessEnv)).toBe('single');
    expect(
      resolveEngineMode({ BBM_ENGINE_MODE: 'two-pass', OPENROUTER_API_KEY: 'k' } as unknown as NodeJS.ProcessEnv),
    ).toBe('two-pass');
    expect(
      resolveEngineMode({ BBM_ENGINE_MODE: 'single', OPENROUTER_API_KEY: 'k' } as unknown as NodeJS.ProcessEnv),
    ).toBe('single');
  });
});
