/**
 * Medición del motor de hoy contra la verdad del set
 *
 * Corre el motor de una sola pasada (el que está desplegado en la página) con
 * `google/gemini-3.1-flash-lite-preview`, el mismo prompt de
 * `buildAnalysisPrompt` y el mismo parser, sobre las 30 fotos del set, y mide
 * lo mismo que se midió para el motor en dos pasadas.
 *
 * La llamada va por OpenRouter (mismo modelo, misma versión) porque la llave de
 * Google AI no está disponible en este entorno; el costo sale de lo que reporta
 * OpenRouter.
 *
 * Uso:
 *   OPENROUTER_API_KEY=... npx tsx scripts/calibracion/hoy.ts --out /tmp/hoy.json
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { MULTILLANTAS_MVP_CONFIG } from '@/lib/engine/mvp/multillantas-mvp-config';
import { buildAnalysisPrompt } from '@/lib/engine/prompt-builder';
import { parseRawLLMResponse } from '@/lib/engine/analyzer';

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

async function main() {
  const opts = args();
  const setPath = opts.set ?? 'scripts/calibracion/set.json';
  const fotosDir = opts.fotos ?? '/downloads';
  const outPath = opts.out ?? '/tmp/hoy.json';
  const model = opts.model ?? 'google/gemini-3.1-flash-lite-preview';
  const apiKey = process.env.OPENROUTER_API_KEY ?? '';
  const concurrencia = Number(opts.concurrencia ?? 4);

  const set = JSON.parse(readFileSync(setPath, 'utf8'));
  const config = MULTILLANTAS_MVP_CONFIG;
  const prompt = buildAnalysisPrompt(config, {});
  const ambiguos = new Set<string>(set.criterios_ambiguos ?? []);

  const fotos: any[] = [];
  let cursor = 0;

  async function trabajador() {
    while (cursor < set.fotos.length) {
      const foto = set.fotos[cursor++];
      const bytes = readFileSync(`${fotosDir}/${foto.id}.png`);
      const startedAt = Date.now();
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:image/png;base64,${bytes.toString('base64')}` } },
              ],
            },
          ],
          max_tokens: 16384,
          reasoning: { effort: 'none' },
        }),
      });
      const ms = Date.now() - startedAt;
      const json: any = await response.json();
      const text: string = json?.choices?.[0]?.message?.content ?? '';
      const limpio = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(limpio);
      } catch {
        const m = limpio.match(/\{[\s\S]*\}/);
        if (m) {
          try {
            data = JSON.parse(m[0]);
          } catch {
            data = {};
          }
        }
      }
      const raw = parseRawLLMResponse(data, config);
      const veredictos: Record<string, Estado> = {};
      for (const area of raw.areas) {
        for (const c of area.criteria) {
          veredictos[c.criterionId] = STATUS_A_ESTADO[(c.status ?? 'not_visible') as keyof typeof STATUS_A_ESTADO];
        }
      }
      fotos.push({
        id: foto.id,
        area: foto.area,
        ms,
        costo: json?.usage?.cost ?? 0,
        tokens: {
          input: json?.usage?.prompt_tokens ?? 0,
          output: json?.usage?.completion_tokens ?? 0,
        },
        parseOk: Object.keys(veredictos).length > 0,
        veredictos,
      });
      console.error(`  ${foto.id} ${Object.keys(veredictos).length} criterios (${ms} ms)`);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrencia, set.fotos.length) }, trabajador));

  // ─── Agregados contra la verdad ───
  let total = 0, aciertos = 0, visibles = 0, aciertosVisibles = 0;
  let inventos = 0, falsosCumple = 0, sobreRigor = 0, ciegos = 0, noVisibles = 0, aciertosNoVisibles = 0;
  for (const foto of fotos) {
    const verdad: Record<string, Estado> = set.fotos.find((f: any) => f.id === foto.id).visibles;
    for (const [id, v] of Object.entries(foto.veredictos) as [string, Estado][]) {
      if (ambiguos.has(id)) continue;
      const esperado = verdad[id] ?? 'no_se_ve';
      total += 1;
      if (v === esperado) aciertos += 1;
      if (esperado !== 'no_se_ve') {
        visibles += 1;
        if (v === esperado) aciertosVisibles += 1;
        else if (v === 'no_se_ve') ciegos += 1;
      } else {
        noVisibles += 1;
        if (v === 'no_se_ve') aciertosNoVisibles += 1;
        if (v === 'no_cumple') inventos += 1;
      }
      if (esperado === 'no_cumple' && v === 'cumple') falsosCumple += 1;
      if (esperado === 'cumple' && v === 'no_cumple') sobreRigor += 1;
    }
  }

  const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((a / b) * 1000) / 10);
  const resumen = {
    modelo: model,
    fotos: fotos.length,
    fotosSinParse: fotos.filter((f) => !f.parseOk).length,
    acuerdoGlobalPct: pct(aciertos, total),
    acuerdoVisiblesPct: pct(aciertosVisibles, visibles),
    acuerdoNoVisiblesPct: pct(aciertosNoVisibles, noVisibles),
    criteriosVisibles: visibles,
    inventos,
    falsosCumple,
    sobreRigor,
    ciegos,
    msPromedio: Math.round(fotos.reduce((s, f) => s + f.ms, 0) / fotos.length),
    costoTotalUsd: Math.round(fotos.reduce((s, f) => s + f.costo, 0) * 1e6) / 1e6,
    tokensPromedio: Math.round(fotos.reduce((s, f) => s + f.tokens.input + f.tokens.output, 0) / fotos.length),
  };

  writeFileSync(outPath, JSON.stringify({ resumen, fotos }, null, 1));
  console.log(JSON.stringify(resumen, null, 1));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
