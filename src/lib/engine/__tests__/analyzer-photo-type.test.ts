/**
 * analyzeWithConfig — filtro por tipo de foto, de punta a punta.
 *
 * The point of these tests: the prompt and the scoring have to agree. If the
 * prompt drops an area but scoring still expects it, the area comes back as
 * `not_visible`, the photo turns `inconclusive` and the field staff is sent to
 * retake a photo that was fine. That was the bug this filter fixes.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { analyzeImageMock } = vi.hoisted(() => ({ analyzeImageMock: vi.fn() }));

vi.mock('@/lib/gemini', () => ({ analyzeImage: analyzeImageMock }));

import { analyzeWithConfig } from '@/lib/engine/analyzer';
import type { ClientConfig } from '@/types/engine';

const CONFIG: ClientConfig = {
  clientId: 'cliente-prueba',
  clientName: 'Cliente de prueba',
  industry: 'retail_btl',
  evaluationAreas: [
    {
      id: 'fachada',
      name: 'Fachada y letrero',
      description: 'Estado de la fachada.',
      weight: 0.5,
      applicableTo: ['facade'],
      criteria: [
        { id: 'fach-limpia', name: 'Fachada limpia', type: 'binary', description: '', weight: 1, critical: true },
      ],
    },
    {
      id: 'anaquel',
      name: 'Anaquel y producto',
      description: 'Exhibición en anaquel.',
      weight: 0.5,
      applicableTo: ['retail_shelf'],
      criteria: [
        { id: 'anq-producto', name: 'Producto exhibido', type: 'binary', description: '', weight: 1, critical: true },
      ],
    },
  ],
  globalScoringMethod: 'weighted',
  passingScore: 70,
  escalationRules: [],
  industryContext: 'Contexto.',
  customInstructions: 'Instrucciones.',
  version: 1,
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
};

function mockGeminiResponse(data: Record<string, unknown>) {
  analyzeImageMock.mockResolvedValue({
    data,
    model: 'gemini-test',
    tokens: { input: 1, output: 1, total: 2 },
    processing_time_ms: 5,
  });
}

beforeEach(() => {
  analyzeImageMock.mockReset();
});

describe('analyzeWithConfig — filtro por tipo de foto', () => {
  it('scores only the areas of the declared type and passes the photo', async () => {
    mockGeminiResponse({
      photoType: 'facade',
      summary: 'Fachada en buen estado.',
      areas: [{ areaId: 'fachada', criteria: [{ criterionId: 'fach-limpia', status: 'pass', rawValue: true }] }],
    });

    const { result } = await analyzeWithConfig('base64', 'image/jpeg', CONFIG, 'key', { photoType: 'facade' });

    expect(result.areas.map((a) => a.areaId)).toEqual(['fachada']);
    expect(result.outcome).toBe('passed');
    expect(result.globalScore).toBe(100);
    expect(result.coverage).toBe(100);
    expect(result.retakeRequired).toBe(false);
  });

  it('sends the filtered prompt to the model', async () => {
    mockGeminiResponse({ photoType: 'facade', summary: 'ok', areas: [] });

    await analyzeWithConfig('base64', 'image/jpeg', CONFIG, 'key', { photoType: 'facade' });

    const prompt = analyzeImageMock.mock.calls[0][2] as string;
    expect(prompt).toContain('Fachada y letrero');
    expect(prompt).not.toContain('Anaquel y producto');
    expect(prompt).toContain('## TIPO DE FOTO');
  });

  it('without a declared type, the area the photo cannot show turns the result inconclusive', async () => {
    mockGeminiResponse({
      photoType: 'facade',
      summary: 'Fachada en buen estado.',
      areas: [{ areaId: 'fachada', criteria: [{ criterionId: 'fach-limpia', status: 'pass', rawValue: true }] }],
    });

    const { result } = await analyzeWithConfig('base64', 'image/jpeg', CONFIG, 'key');

    expect(result.areas.map((a) => a.areaId)).toEqual(['fachada', 'anaquel']);
    expect(result.outcome).toBe('inconclusive');
    expect(result.retakeRequired).toBe(true);
  });

  it('evaluates every area when the declared type matches none of them', async () => {
    mockGeminiResponse({
      photoType: 'equipment',
      summary: 'Sin áreas configuradas para este tipo.',
      areas: [],
    });

    const { result } = await analyzeWithConfig('base64', 'image/jpeg', CONFIG, 'key', { photoType: 'equipment' });

    expect(result.areas.map((a) => a.areaId)).toEqual(['fachada', 'anaquel']);
    expect(result.outcome).toBe('inconclusive');
  });

  it('keeps the existing behaviour for a config with no applicableTo', async () => {
    const legacyConfig: ClientConfig = {
      ...CONFIG,
      evaluationAreas: CONFIG.evaluationAreas.map(({ applicableTo, ...area }) => area),
    };

    mockGeminiResponse({
      photoType: 'facade',
      summary: 'ok',
      areas: [
        { areaId: 'fachada', criteria: [{ criterionId: 'fach-limpia', status: 'pass', rawValue: true }] },
        { areaId: 'anaquel', criteria: [{ criterionId: 'anq-producto', status: 'pass', rawValue: true }] },
      ],
    });

    const { result } = await analyzeWithConfig('base64', 'image/jpeg', legacyConfig, 'key', {
      photoType: 'facade',
    });

    expect(result.areas).toHaveLength(2);
    expect(result.outcome).toBe('passed');
    expect(result.coverage).toBe(100);
  });

  it('honours an explicit timeout in the options', async () => {
    analyzeImageMock.mockImplementation(() => new Promise(() => {}));

    await expect(
      analyzeWithConfig('base64', 'image/jpeg', CONFIG, 'key', { photoType: 'facade', timeoutMs: 10 }),
    ).rejects.toThrow('Gemini analysis timeout');
  });
});
