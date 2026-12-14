import { describe, it, expect } from 'vitest';
import { buildAnalysisPrompt, buildEscalationPrompt } from '@/lib/engine/prompt-builder';
import { QSR_DEFAULT_CONFIG } from '@/lib/engine/qsr-default-config';
import type { AreaResult, ClientConfig } from '@/types/engine';

// ─── buildAnalysisPrompt ─────────────────────────────────────────────────────

describe('buildAnalysisPrompt', () => {
  const prompt = buildAnalysisPrompt(QSR_DEFAULT_CONFIG);

  it('contains all evaluation area names', () => {
    for (const area of QSR_DEFAULT_CONFIG.evaluationAreas) {
      expect(prompt).toContain(area.name);
    }
  });

  it('contains all criterion names', () => {
    for (const area of QSR_DEFAULT_CONFIG.evaluationAreas) {
      for (const criterion of area.criteria) {
        expect(prompt).toContain(criterion.name);
      }
    }
  });

  it('contains weight values for evaluation areas', () => {
    for (const area of QSR_DEFAULT_CONFIG.evaluationAreas) {
      expect(prompt).toContain(String(area.weight));
    }
  });

  it('marks critical criteria with "[CRÍTICO]"', () => {
    const hasCritical = QSR_DEFAULT_CONFIG.evaluationAreas
      .flatMap((a) => a.criteria)
      .some((c) => c.critical);

    expect(hasCritical).toBe(true);
    expect(prompt).toContain('[CRÍTICO]');
  });

  it('contains scoring method instruction', () => {
    // QSR_DEFAULT_CONFIG uses "weighted" method
    expect(prompt).toContain('ponderado');
  });

  it('contains industry context wrapped in delimiters', () => {
    expect(prompt).toContain('=== CONTEXTO DEL CLIENTE');
    expect(prompt).toContain('=== FIN CONTEXTO ===');
    expect(prompt).toContain(QSR_DEFAULT_CONFIG.industryContext);
  });

  it('contains the anti-scoring instruction (NO calcules scores)', () => {
    expect(prompt).toContain('NO calcules scores');
  });

  it('contains dynamic JSON schema with area IDs', () => {
    for (const area of QSR_DEFAULT_CONFIG.evaluationAreas) {
      expect(prompt).toContain(`"areaId": "${area.id}"`);
    }
  });
});

// ─── buildEscalationPrompt ───────────────────────────────────────────────────

describe('buildEscalationPrompt', () => {
  const mockAreaResults: AreaResult[] = [
    {
      areaId: 'condition',
      areaName: 'Condición',
      score: 30,
      weight: 0.25,
      passed: false,
      status: 'failed',
      coverage: 100,
      retakeRequired: false,
      criteria: [
        {
          criterionId: 'crit-floor-clean',
          criterionName: 'Limpieza del área',
          type: 'scale',
          rawValue: 1,
          normalizedScore: 0,
          critical: true,
          failed: true,
          status: 'fail',
          scored: true,
          failureReason: 'Piso con residuos visibles',
          observation: 'Piso con residuos visibles',
        },
        {
          criterionId: 'crit-safety',
          criterionName: 'Sin problemas de seguridad',
          type: 'binary',
          rawValue: false,
          normalizedScore: 0,
          critical: true,
          failed: true,
          status: 'fail',
          scored: true,
          failureReason: 'Cable expuesto en zona de tránsito',
          observation: 'Cable expuesto en zona de tránsito',
        },
        {
          criterionId: 'crit-lighting',
          criterionName: 'Iluminación',
          type: 'scale',
          rawValue: 2,
          normalizedScore: 50,
          critical: false,
          failed: false,
          status: 'pass',
          scored: true,
        },
      ],
    },
  ];

  const prompt = buildEscalationPrompt(QSR_DEFAULT_CONFIG, mockAreaResults);

  it('includes failed criteria information', () => {
    // Both failed criterion names should appear in the escalation prompt
    expect(prompt).toContain('Limpieza del área');
    expect(prompt).toContain('Sin problemas de seguridad');
  });

  it('includes area name and score from area results', () => {
    expect(prompt).toContain('Condición');
    expect(prompt).toContain('30/100');
  });

  it('marks critical failed criteria with [CRÍTICO]', () => {
    expect(prompt).toContain('[CRÍTICO]');
  });

  it('includes failure observations', () => {
    expect(prompt).toContain('Piso con residuos visibles');
    expect(prompt).toContain('Cable expuesto en zona de tránsito');
  });

  it('includes escalation rules context', () => {
    // At least one escalation rule description should appear
    expect(prompt).toContain('REGLAS DE ESCALACIÓN');
  });

  it('includes industry context between delimiters', () => {
    expect(prompt).toContain('=== CONTEXTO DEL CLIENTE');
    expect(prompt).toContain('=== FIN CONTEXTO ===');
    expect(prompt).toContain(QSR_DEFAULT_CONFIG.industryContext);
  });
});

// ─── Three-state criteria in the prompts ────────────────────────────────────

describe('buildAnalysisPrompt — tres estados por criterio', () => {
  const prompt = buildAnalysisPrompt(QSR_DEFAULT_CONFIG);

  it('explains the three states', () => {
    expect(prompt).toContain('ESTADOS POR CRITERIO');
    expect(prompt).toContain('`pass`');
    expect(prompt).toContain('`fail`');
    expect(prompt).toContain('`not_visible`');
  });

  it('tells the model not to guess and to use not_visible instead of fail', () => {
    expect(prompt).toContain('No adivines');
    expect(prompt).toContain('usa `not_visible`, no `fail`');
  });

  it('says not_visible is not a failure and means retake the photo', () => {
    expect(prompt).toContain('NO es una falla');
    expect(prompt).toContain('la foto debe repetirse');
  });

  it('asks for failureReason only when the state is fail', () => {
    expect(prompt).toContain('"status": "pass | fail | not_visible"');
    expect(prompt).toContain('SOLO si status es fail');
  });

  it('accepts null as the value of a criterion that cannot be seen', () => {
    expect(prompt).toContain('| null');
    expect(prompt).toContain('`rawValue` va en `null`');
  });

  it('lists the three values per criterion type', () => {
    expect(prompt).toContain('cumple (true) / no cumple (false) / no se ve');
    expect(prompt).toContain('número en el rango / no se ve');
    expect(prompt).toContain('entero / no se ve');
  });
});

describe('buildEscalationPrompt — criterios no visibles', () => {
  const areaResults: AreaResult[] = [
    {
      areaId: 'condition',
      areaName: 'Condición',
      score: null,
      weight: 0.25,
      passed: false,
      status: 'inconclusive',
      coverage: 0,
      retakeRequired: true,
      criteria: [
        {
          criterionId: 'crit-extinguisher',
          criterionName: 'Extintor visible y vigente',
          type: 'binary',
          rawValue: null,
          normalizedScore: null,
          critical: true,
          failed: false,
          status: 'not_visible',
          scored: false,
          observation: 'El extintor queda fuera de cuadro',
        },
      ],
    },
  ];

  const prompt = buildEscalationPrompt(QSR_DEFAULT_CONFIG, areaResults);

  it('lists the not-visible criteria as a retake, not as a failure', () => {
    expect(prompt).toContain('NO se ven');
    expect(prompt).toContain('Extintor visible y vigente');
    expect(prompt).toContain('no son fallas');
  });

  it('shows the area state and coverage', () => {
    expect(prompt).toContain('sin evidencia suficiente');
    expect(prompt).toContain('estado: inconclusive');
    expect(prompt).toContain('cobertura: 0%');
  });
});

// ─── buildAnalysisPrompt — filtro por tipo de foto ───────────────────────────

describe('buildAnalysisPrompt — filtro por tipo de foto', () => {
  const config: ClientConfig = {
    clientId: 'cliente-prueba',
    clientName: 'Cliente de prueba',
    industry: 'retail_btl',
    evaluationAreas: [
      {
        id: 'fachada',
        name: 'Fachada y letrero',
        description: 'Estado de la fachada y del letrero.',
        weight: 0.4,
        applicableTo: ['facade'],
        criteria: [
          {
            id: 'fach-limpia',
            name: 'Fachada limpia',
            type: 'binary',
            description: '',
            weight: 1,
            critical: true,
          },
        ],
      },
      {
        id: 'anaquel',
        name: 'Anaquel y producto',
        description: 'Exhibición del producto en anaquel.',
        weight: 0.4,
        applicableTo: ['retail_shelf'],
        criteria: [
          {
            id: 'anq-producto',
            name: 'Producto exhibido',
            type: 'binary',
            description: '',
            weight: 1,
            critical: false,
          },
        ],
      },
      {
        id: 'orden-local',
        name: 'Orden general del local',
        description: 'Orden y limpieza generales.',
        weight: 0.2,
        criteria: [
          {
            id: 'gen-orden',
            name: 'Local ordenado',
            type: 'binary',
            description: '',
            weight: 1,
            critical: false,
          },
        ],
      },
    ],
    globalScoringMethod: 'weighted',
    passingScore: 70,
    escalationRules: [],
    industryContext: 'Contexto de prueba.',
    customInstructions: 'Instrucciones de prueba.',
    version: 1,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
  };

  it('evaluates every area when the photo declares no type', () => {
    const prompt = buildAnalysisPrompt(config);

    expect(prompt).toContain('Fachada y letrero');
    expect(prompt).toContain('Anaquel y producto');
    expect(prompt).toContain('Orden general del local');
    expect(prompt).not.toContain('## TIPO DE FOTO');
  });

  it('keeps only the areas of the declared type, plus the ones that apply everywhere', () => {
    const prompt = buildAnalysisPrompt(config, { photoType: 'facade' });

    expect(prompt).toContain('Fachada y letrero');
    expect(prompt).toContain('Orden general del local');
    expect(prompt).not.toContain('Anaquel y producto');
  });

  it('leaves the excluded areas out of the response schema too', () => {
    const prompt = buildAnalysisPrompt(config, { photoType: 'facade' });

    expect(prompt).toContain('"areaId": "fachada"');
    expect(prompt).toContain('"areaId": "orden-local"');
    expect(prompt).not.toContain('"areaId": "anaquel"');
    expect(prompt).not.toContain('anq-producto');
  });

  it('states the declared type and forbids evaluating the excluded areas', () => {
    const prompt = buildAnalysisPrompt(config, { photoType: 'facade' });

    expect(prompt).toContain('## TIPO DE FOTO');
    expect(prompt).toContain('La foto se declaró como `facade`');
    expect(prompt).toContain('Solo se evalúan las áreas que aplican a ese tipo de foto (2 de 3)');
    expect(prompt).toContain('No evalúes ni devuelvas áreas que no estén en la lista');
  });

  it('normalizes the declared type before matching', () => {
    const prompt = buildAnalysisPrompt(config, { photoType: 'Retail Shelf' });

    expect(prompt).toContain('Anaquel y producto');
    expect(prompt).not.toContain('Fachada y letrero');
    expect(prompt).toContain('`retail_shelf`');
  });

  it('keeps the areas that apply everywhere when the other areas do not match', () => {
    const prompt = buildAnalysisPrompt(config, { photoType: 'equipment' });

    expect(prompt).toContain('Orden general del local');
    expect(prompt).not.toContain('Fachada y letrero');
    expect(prompt).not.toContain('Anaquel y producto');
  });

  it('falls back to every area when no area declares the type, and says so', () => {
    const allTyped: ClientConfig = {
      ...config,
      evaluationAreas: config.evaluationAreas.filter((area) => area.applicableTo !== undefined),
    };

    const prompt = buildAnalysisPrompt(allTyped, { photoType: 'equipment' });

    expect(prompt).toContain('Fachada y letrero');
    expect(prompt).toContain('Anaquel y producto');
    expect(prompt).toContain('Ninguna área declara ese tipo de foto, así que se evalúan todas.');
  });

  it('does not filter a "general" photo', () => {
    const prompt = buildAnalysisPrompt(config, { photoType: 'general' });

    expect(prompt).toContain('Fachada y letrero');
    expect(prompt).toContain('Anaquel y producto');
    expect(prompt).not.toContain('No evalúes ni devuelvas áreas');
  });
});
