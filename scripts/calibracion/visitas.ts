/**
 * Medición de la agregación por visita
 *
 * Agrupa el set de 30 fotos en 10 visitas de 3 fotos por área, juzga cada foto
 * con el paso de decisión, agrega los veredictos y calcula el puntaje una sola
 * vez sobre lo agregado. Compara contra la verdad agregada con la misma regla.
 *
 * Uso:
 *   OPENROUTER_API_KEY=... npx tsx scripts/calibracion/visitas.ts \
 *     --set scripts/calibracion/set.json --fotos /downloads --out /tmp/visitas.json
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { MULTILLANTAS_MVP_CONFIG } from '@/lib/engine/mvp/multillantas-mvp-config';
import {
  buildCatalogState,
  buildDecisionQuestions,
  normalizeChoice,
} from '@/lib/engine/two-pass';
import { callDecisions, type StatePart } from '@/lib/engine/openrouter';
import { aggregateRawResponses } from '@/lib/engine/visit-aggregation';
import { scoreArea } from '@/lib/engine/analyzer';
import type { CriterionStatus, RawLLMResponse } from '@/types/engine';

type Estado = 'cumple' | 'no_cumple' | 'no_se_ve';
const STATUS_A_ESTADO = { pass: 'cumple', fail: 'no_cumple', not_visible: 'no_se_ve' } as const;

function args() {
  const out: Record<string, string> = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
  }
  return out;
}

function aggregateEstados(estados: Estado[]): Estado {
  if (estados.includes('no_cumple')) return 'no_cumple';
  if (estados.includes('cumple')) return 'cumple';
  return 'no_se_ve';
}

async function main() {
  const opts = args();
  const setPath = opts.set ?? 'scripts/calibracion/set.json';
  const fotosDir = opts.fotos ?? '/downloads';
  const outPath = opts.out ?? '/tmp/visitas.json';
  const apiKey = process.env.OPENROUTER_API_KEY ?? '';
  const model = opts.model ?? 'typesafe/jev-1.16';

  const set = JSON.parse(readFileSync(setPath, 'utf8'));
  const areas = MULTILLANTAS_MVP_CONFIG.evaluationAreas;
  const state = buildCatalogState(areas, 'jev');
  const questions = buildDecisionQuestions(areas, 'jev');

  const porArea = new Map<string, any[]>();
  for (const foto of set.fotos) {
    if (!porArea.has(foto.area)) porArea.set(foto.area, []);
    porArea.get(foto.area)!.push(foto);
  }

  const visitas: any[] = [];
  let fotosSinPuntaje = 0;
  let fotosTotal = 0;
  let noSeVePorFoto = 0;
  let noSeVeAgregado = 0;
  let aciertosPorFoto = 0;
  let visiblesPorFoto = 0;
  let aciertosVisita = 0;
  let visiblesVisita = 0;

  for (const [areaId, fotos] of Array.from(porArea.entries())) {
    const respuestas: RawLLMResponse[] = [];
    const estadosPorFoto: Array<Record<string, Estado>> = [];

    for (const foto of fotos) {
      const bytes = readFileSync(`${fotosDir}/${foto.id}.png`);
      const estado: Array<string | StatePart> = [
        state,
        { type: 'image_url', image_url: { url: `data:image/png;base64,${bytes.toString('base64')}` } },
      ];
      const result = await callDecisions({ apiKey, model, state: estado, questions, timeoutMs: 60000 });
      const mapa: Record<string, Estado> = {};
      const areasRaw = areas.map((area) => ({
        areaId: area.id,
        criteria: area.criteria.map((criterio) => {
          const answer = result.answers.find((a) => a.questionId === criterio.id);
          const status = normalizeChoice(answer?.choice ?? null);
          mapa[criterio.id] = STATUS_A_ESTADO[status];
          return {
            criterionId: criterio.id,
            status: status as CriterionStatus,
            rawValue: status === 'pass' ? true : status === 'fail' ? false : null,
          };
        }),
      }));
      respuestas.push({ areas: areasRaw, summary: '' });
      estadosPorFoto.push(mapa);

      // Puntaje por foto, como lo hace la página hoy.
      const area = areas.find((a) => a.id === areaId)!;
      const { areaResult } = scoreArea(area, areasRaw.find((a) => a.areaId === areaId)!.criteria, 70, {
        minCoverage: MULTILLANTAS_MVP_CONFIG.minCoverage,
      });
      fotosTotal += 1;
      if (areaResult.status === 'inconclusive') fotosSinPuntaje += 1;
      for (const estadoFoto of Object.values(mapa)) if (estadoFoto === 'no_se_ve') noSeVePorFoto += 1;
    }

    const agregado = aggregateRawResponses(respuestas);
    const area = areas.find((a) => a.id === areaId)!;
    const { areaResult: areaAgregada } = scoreArea(
      area,
      agregado.areas.find((a) => a.areaId === areaId)?.criteria ?? [],
      70,
      { minCoverage: MULTILLANTAS_MVP_CONFIG.minCoverage },
    );

    const veredictosAgregados: Record<string, Estado> = {};
    for (const a of agregado.areas) {
      for (const c of a.criteria) veredictosAgregados[c.criterionId] = STATUS_A_ESTADO[c.status ?? 'not_visible'];
    }
    for (const v of Object.values(veredictosAgregados)) if (v === 'no_se_ve') noSeVeAgregado += 1;

    // Verdad agregada con la misma regla.
    const verdadAgregada: Record<string, Estado> = {};
    const ids = new Set<string>();
    for (const foto of fotos) for (const id of Object.keys(foto.visibles)) ids.add(id);
    for (const id of Array.from(ids)) {
      verdadAgregada[id] = aggregateEstados(fotos.map((f: any) => f.visibles[id] ?? 'no_se_ve'));
    }

    // Acuerdo por foto (contra la verdad de cada foto) y acuerdo de la visita.
    for (let i = 0; i < fotos.length; i += 1) {
      for (const [id, verdad] of Object.entries(fotos[i].visibles as Record<string, Estado>)) {
        visiblesPorFoto += 1;
        if (estadosPorFoto[i][id] === verdad) aciertosPorFoto += 1;
      }
    }
    for (const [id, verdad] of Object.entries(verdadAgregada)) {
      if (verdad === 'no_se_ve') continue;
      visiblesVisita += 1;
      if (veredictosAgregados[id] === verdad) aciertosVisita += 1;
    }

    visitas.push({
      area: areaId,
      fotos: fotos.map((f: any) => f.id),
      estadoAgregado: areaAgregada.status,
      puntajeAgregado: areaAgregada.score,
      cobertura: areaAgregada.coverage,
      noSeVeAgregado: Object.values(veredictosAgregados).filter((v) => v === 'no_se_ve').length,
      noSeVePorFoto: estadosPorFoto.map((m) => Object.values(m).filter((v) => v === 'no_se_ve').length),
      noSeVeAreaPorFoto: estadosPorFoto.map(
        (m) => area.criteria.filter((c) => m[c.id] === 'no_se_ve').length,
      ),
      noSeVeAreaAgregado: area.criteria.filter((c) => veredictosAgregados[c.id] === 'no_se_ve').length,
      criteriosArea: area.criteria.length,
      criteriosVisiblesVisita: Object.values(verdadAgregada).filter((v) => v !== 'no_se_ve').length,
      aciertosVisita: Object.entries(verdadAgregada).filter(
        ([id, v]) => v !== 'no_se_ve' && veredictosAgregados[id] === v,
      ).length,
    });
  }

  const resumen = {
    modelo: model,
    fotos: fotosTotal,
    visitas: visitas.length,
    noSeVePorFotoPromedio: Math.round((noSeVePorFoto / fotosTotal) * 10) / 10,
    noSeVePorVisita: noSeVeAgregado,
    noSeVeAreaPorFotoPromedio:
      Math.round((visitas.reduce((s: number, v: any) => s + v.noSeVeAreaPorFoto.reduce((a: number, b: number) => a + b, 0), 0) / (visitas.length * 3)) * 10) / 10,
    noSeVeAreaPorVisitaPromedio:
      Math.round((visitas.reduce((s: number, v: any) => s + v.noSeVeAreaAgregado, 0) / visitas.length) * 10) / 10,
    criteriosRecuperados: noSeVePorFoto - noSeVeAgregado,
    fotosSinPuntaje,
    visitasSinPuntaje: visitas.filter((v) => v.estadoAgregado === 'inconclusive').length,
    acuerdoPorFotoPct: Math.round((100 * aciertosPorFoto) / visiblesPorFoto * 10) / 10,
    acuerdoVisitaPct: Math.round((100 * aciertosVisita) / visiblesVisita * 10) / 10,
    detalle: visitas,
  };

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(resumen, null, 1));
  console.log(JSON.stringify({ ...resumen, detalle: undefined }, null, 1));
  console.log('\nVisitas:');
  for (const v of visitas) {
    console.log(
      `  ${v.area}: ${v.estadoAgregado} score=${v.puntajeAgregado} cobertura=${v.cobertura}% noSeVe ${v.noSeVePorFoto.join('+')} → ${v.noSeVeAgregado}`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
