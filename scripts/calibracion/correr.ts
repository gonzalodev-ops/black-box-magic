/**
 * Calibración del paso de decisión (Multi Llantas, 64 criterios)
 *
 * Corre el paso de decisión del motor en dos pasadas contra el set sintético
 * de `set.json`, compara cada veredicto con la verdad de referencia que el set
 * declara y escribe el detalle de las discrepancias.
 *
 * La verdad de referencia es la rúbrica más el defecto que se inyectó al
 * generar la foto; nunca lo que diga el motor viejo. Todo criterio que la foto
 * no muestra vale `no_se_ve` en la verdad.
 *
 * Uso:
 *   OPENROUTER_API_KEY=... npx tsx scripts/calibracion/correr.ts \
 *     --set scripts/calibracion/set.json \
 *     --fotos /downloads \
 *     --out scripts/calibracion/resultados/<version>.json
 *
 * Opciones: --model (default typesafe/jev-1.16), --prompt jev|gemini (fuerza la
 * variante), --concurrencia (default 4), --limite (para pruebas rápidas).
 *
 * El paso de decisión se corre sin tipo de foto: las 64 preguntas de las 10
 * áreas en cada foto. Así se mide también si el modelo inventa fallas en zonas
 * que la foto no muestra.
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { MULTILLANTAS_MVP_CONFIG } from '@/lib/engine/mvp/multillantas-mvp-config';
import {
  buildCatalogState,
  buildDecisionQuestions,
  normalizeChoice,
  resolveDecisionVariant,
} from '@/lib/engine/two-pass';
import { callDecisions, type StatePart } from '@/lib/engine/openrouter';
import { classifyPhotoAreas } from '@/lib/engine/photo-classifier';

type Estado = 'cumple' | 'no_cumple' | 'no_se_ve';

interface FotoSet {
  id: string;
  area: string;
  photo_type: string;
  prompt: string;
  visibles: Record<string, Estado>;
  defects: string[];
}

interface SetCalibracion {
  version: number;
  descripcion: string;
  fotos: FotoSet[];
  criterios_ambiguos?: string[];
}

const STATUS_A_ESTADO = {
  pass: 'cumple',
  fail: 'no_cumple',
  not_visible: 'no_se_ve',
} as const;

function args() {
  const out: Record<string, string> = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    const value = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
    out[key] = value;
  }
  return out;
}

async function main() {
  const opts = args();
  const setPath = opts.set ?? 'scripts/calibracion/set.json';
  const fotosDir = opts.fotos ?? '/downloads';
  const outPath = opts.out ?? 'scripts/calibracion/resultados/ultimo.json';
  const model: string = opts.model ?? 'typesafe/jev-1.16';
  const concurrencia = Number(opts.concurrencia ?? 4);
  const limite = opts.limite ? Number(opts.limite) : undefined;

  if (opts.prompt) process.env.BBM_DECISION_PROMPT = opts.prompt;

  const apiKey: string = process.env.OPENROUTER_API_KEY ?? '';
  if (!apiKey) throw new Error('Falta OPENROUTER_API_KEY');

  const set: SetCalibracion = JSON.parse(readFileSync(setPath, 'utf8'));
  const todas = limite ? set.fotos.slice(0, limite) : set.fotos;
  const fotos = todas.filter((foto) => {
    const ok = existsSync(`${fotosDir}/${foto.id}.png`);
    if (!ok) console.error(`  falta ${foto.id}.png, se omite`);
    return ok;
  });
  const areas = MULTILLANTAS_MVP_CONFIG.evaluationAreas;
  const ambiguos = new Set(set.criterios_ambiguos ?? []);
  const variant = resolveDecisionVariant(model);
  const soloArea = opts['solo-area'] === 'true';
  const conZona = opts.zona === 'true';
  const autoArea = opts['auto-area'] === 'true';
  const topArea = opts['top-area'] === 'true';
  const umbral = Number(opts.umbral ?? 0.5);
  const clasificacion: Array<{ foto: string; real: string; predichas: string[]; acierto: boolean; confianza: number; costo: number }> = [];
  const areaDeCriterio = new Map<string, string>();
  for (const area of areas) for (const criterio of area.criteria) areaDeCriterio.set(criterio.id, area.name);
  const conZonaPrefijo = (preguntas: typeof questions) =>
    preguntas.map((q) => ({
      ...q,
      instructions: `Zona: ${areaDeCriterio.get(q.id) ?? 'punto de venta'}. ${q.instructions}`,
    }));
  const baseState = buildCatalogState(areas, variant);
  // `--rules` permite comparar versiones del prompt sin tocar el motor: el
  // archivo reemplaza el bloque de reglas y el catálogo se toma del motor.
  // El catálogo se toma del texto que arma el motor, desde la primera área,
  // para que la única diferencia entre versiones sea el bloque de reglas.
  const corte = baseState.indexOf('\n\n1. ');
  const catalogo = corte >= 0 ? baseState.slice(corte) : baseState;
  const state = opts.rules
    ? `${readFileSync(opts.rules, 'utf8').trim()}\n\n## CATÁLOGO${catalogo}`
    : baseState;
  const questions = buildDecisionQuestions(areas, variant);

  console.error(
    `Modelo ${model} · variante ${variant} · ${fotos.length} fotos · ${questions.length} criterios por foto`,
  );

  const porFoto: any[] = [];
  let cursor = 0;

  async function trabajador() {
    while (cursor < fotos.length) {
      const foto = fotos[cursor++];
      const bytes = readFileSync(`${fotosDir}/${foto.id}.png`);
      const startedAt = Date.now();
      const dataUrlFoto = `data:image/png;base64,${bytes.toString('base64')}`;
      let areaFoto = areas.filter((a) => a.id === foto.area);
      let costoClasificacion = 0;
      if (autoArea || topArea) {
        // Con --top-area se pide la lista completa (umbral 0) y se toma la más
        // probable: una sola área, igual que el selector manual.
        const clas = await classifyPhotoAreas(dataUrlFoto, { apiKey, model, areas, umbral: topArea ? 0 : umbral });
        costoClasificacion = clas.usage.costUsd ?? 0;
        areaFoto = areas.filter((a) => (topArea ? a.id === clas.areaIds[0] : clas.areaIds.includes(a.id)));
        if (areaFoto.length === 0) areaFoto = areas;
        clasificacion.push({
          foto: foto.id,
          real: foto.area,
          predichas: topArea ? clas.areaIds.slice(0, 1) : clas.areaIds,
          acierto: topArea ? clas.areaIds[0] === foto.area : clas.areaIds.includes(foto.area),
          confianza: Math.max(...Object.values(clas.probabilities)),
          costo: costoClasificacion,
        });
      }
      const acotado = soloArea || autoArea || topArea;
      const stateFoto = acotado ? buildCatalogState(areaFoto, variant) : state;
      const base = acotado ? buildDecisionQuestions(areaFoto, variant) : questions;
      const preguntasFoto = conZona ? conZonaPrefijo(base) : base;
      const estado: Array<string | StatePart> = [
        stateFoto,
        { type: 'image_url', image_url: { url: dataUrlFoto } },
      ];
      const result = await callDecisions({
        apiKey,
        model,
        state: estado,
        questions: preguntasFoto,
        timeoutMs: 60000,
      });
      const veredictos: Record<string, { verdad: Estado; obtenido: Estado; choice: string | null; confianza?: number }> = {};
      for (const question of preguntasFoto) {
        if (ambiguos.has(question.id)) continue;
        const answer = result.answers.find((a) => a.questionId === question.id);
        const obtenido = STATUS_A_ESTADO[normalizeChoice(answer?.choice ?? null)];
        const verdad = foto.visibles[question.id] ?? 'no_se_ve';
        veredictos[question.id] = {
          verdad,
          obtenido,
          choice: answer?.choice ?? null,
          confianza: answer?.confidence,
        };
      }
      // Criterios que la foto sí muestra y que no se preguntaron porque su área
      // no quedó clasificada: cuentan como no juzgados, no como acierto.
      for (const [criterioId, verdad] of Object.entries(foto.visibles)) {
        if (veredictos[criterioId]) continue;
        veredictos[criterioId] = { verdad, obtenido: 'no_se_ve', choice: null };
      }
      porFoto.push({
        id: foto.id,
        costoClasificacion,
        areaClasificada: areaFoto.map((a) => a.id),
        area: foto.area,
        ms: Date.now() - startedAt,
        usage: result.usage,
        veredictos,
      });
      console.error(`  ${foto.id} listo (${Date.now() - startedAt} ms)`);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrencia, fotos.length) }, trabajador));

  // ─── Agregados ───
  const criterios = new Map<string, { area: string; nombre: string }>();
  for (const area of areas) {
    for (const criterio of area.criteria) criterios.set(criterio.id, { area: area.id, nombre: area.name });
  }

  const cuenta = {
    total: 0,
    aciertos: 0,
    visibles: 0,
    aciertosVisibles: 0,
    noVisibles: 0,
    aciertosNoVisibles: 0,
    inventos: 0, // verdad no_se_ve → modelo no_cumple
    falsosCumple: 0, // verdad no_cumple → modelo cumple
    sobreRigor: 0, // verdad cumple → modelo no_cumple
    ciegos: 0, // verdad visible → modelo no_se_ve
  };

  const porArea = new Map<string, { visibles: number; aciertos: number; total: number; aciertosTotal: number }>();
  const discrepancias: any[] = [];
  const porCriterio = new Map<string, { visibles: number; aciertos: number }>();

  for (const foto of porFoto) {
    for (const [id, v] of Object.entries(foto.veredictos) as [string, any][]) {
      const area = criterios.get(id)?.area ?? '?';
      const a = porArea.get(area) ?? { visibles: 0, aciertos: 0, total: 0, aciertosTotal: 0 };
      const c = porCriterio.get(id) ?? { visibles: 0, aciertos: 0 };
      cuenta.total += 1;
      a.total += 1;
      if (v.verdad === v.obtenido) {
        cuenta.aciertos += 1;
        a.aciertosTotal += 1;
      }
      if (v.verdad !== 'no_se_ve') {
        cuenta.visibles += 1;
        a.visibles += 1;
        c.visibles += 1;
        if (v.verdad === v.obtenido) {
          cuenta.aciertosVisibles += 1;
          a.aciertos += 1;
          c.aciertos += 1;
        } else {
          discrepancias.push({ foto: foto.id, area, criterio: id, ...v });
        }
      } else {
        cuenta.noVisibles += 1;
        if (v.obtenido === 'no_se_ve') cuenta.aciertosNoVisibles += 1;
        if (v.obtenido === 'no_cumple') {
          cuenta.inventos += 1;
          discrepancias.push({ foto: foto.id, area, criterio: id, ...v });
        }
      }
      if (v.verdad === 'no_cumple' && v.obtenido === 'cumple') cuenta.falsosCumple += 1;
      if (v.verdad === 'cumple' && v.obtenido === 'no_cumple') cuenta.sobreRigor += 1;
      if (v.verdad !== 'no_se_ve' && v.obtenido === 'no_se_ve') cuenta.ciegos += 1;
      porArea.set(area, a);
      porCriterio.set(id, c);
    }
  }

  const pct = (n: number, d: number) => (d === 0 ? 0 : Math.round((n / d) * 1000) / 10);
  const resumen = {
    modelo: model,
    variante: variant,
    fotos: porFoto.length,
    criteriosPorFoto: questions.length,
    acuerdoGlobalPct: pct(cuenta.aciertos, cuenta.total),
    acuerdoVisiblesPct: pct(cuenta.aciertosVisibles, cuenta.visibles),
    acuerdoNoVisiblesPct: pct(cuenta.aciertosNoVisibles, cuenta.noVisibles),
    criteriosVisibles: cuenta.visibles,
    inventos: cuenta.inventos,
    falsosCumple: cuenta.falsosCumple,
    sobreRigor: cuenta.sobreRigor,
    ciegos: cuenta.ciegos,
    msPromedio: Math.round(porFoto.reduce((s, f) => s + f.ms, 0) / porFoto.length),
    costoTotalUsd:
      Math.round(porFoto.reduce((s, f) => s + (f.usage.costUsd ?? 0) + (f.costoClasificacion ?? 0), 0) * 1e6) / 1e6,
    clasificacion: clasificacion.length
      ? {
          aciertos: clasificacion.filter((c) => c.acierto).length,
          total: clasificacion.length,
          areasPromedio:
            Math.round((clasificacion.reduce((s, c) => s + c.predichas.length, 0) / clasificacion.length) * 10) / 10,
          errores: clasificacion.filter((c) => !c.acierto),
        }
      : undefined,
    porArea: Object.fromEntries(
      Array.from(porArea.entries()).map(([k, v]) => [
        k,
        { visibles: v.visibles, acuerdoVisiblesPct: pct(v.aciertos, v.visibles), acuerdoTotalPct: pct(v.aciertosTotal, v.total) },
      ]),
    ),
    porCriterio: Object.fromEntries(
      Array.from(porCriterio.entries())
        .filter(([, v]) => v.visibles > 0)
        .map(([k, v]) => [k, { visibles: v.visibles, acuerdoPct: pct(v.aciertos, v.visibles) }]),
    ),
  };

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify({ resumen, discrepancias, porFoto }, null, 1));

  console.log(JSON.stringify(resumen, null, 1));
  console.log(`\n${discrepancias.length} discrepancias → ${outPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
