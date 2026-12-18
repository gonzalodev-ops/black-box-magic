/**
 * Calibración del motor por evidencia (Multi Llantas, 64 criterios)
 *
 * Corre el motor nuevo —una llamada que describe, reglas que deciden— contra el
 * set sintético de `set.json` y compara cada veredicto con la verdad de
 * referencia, con las mismas métricas que `correr.ts` para que las dos
 * generaciones se puedan poner en la misma tabla:
 *
 * - acuerdo en criterios visibles
 * - fallas inventadas (verdad no_se_ve → motor no_cumple)
 * - ciegos (verdad visible → motor no_se_ve)
 * - falsos cumple y sobre rigor
 * - costo y tiempo por foto
 * - veredictos que afirman algo sin evidencia que los explique
 *
 * Además agrega por visita: las fotos se agrupan por área del set (tres fotos
 * por área) y el veredicto por criterio se agrega entre fotos, que es como
 * funcionaría en producción.
 *
 * Uso:
 *   OPENROUTER_API_KEY=... npx tsx scripts/calibracion/correr-evidencia.ts \
 *     --set scripts/calibracion/set.json \
 *     --fotos /downloads \
 *     --out scripts/calibracion/resultados/evidencia.json
 *
 * Opciones: --modelo (default google/gemini-2.5-flash-lite), --concurrencia
 * (default 4), --limite, --visitas (agrupa por área; default sí).
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { MULTILLANTAS_MVP_CONFIG } from '@/lib/engine/mvp/multillantas-mvp-config';
import { analizarFotoConEvidencia, agregarVisita, veredictosSinEvidencia } from '@/lib/engine/evidencia/motor';
import { MODELO_EVIDENCIA_DEFAULT } from '@/lib/engine/evidencia/prompt';
import type { Estado } from '@/lib/engine/evidencia/reglas';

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

const pct = (n: number, d: number) => (d === 0 ? 0 : Math.round((n / d) * 1000) / 10);

async function main() {
  const opts = args();
  const setPath = opts.set ?? 'scripts/calibracion/set.json';
  const fotosDir = opts.fotos ?? '/downloads';
  const outPath = opts.out ?? 'scripts/calibracion/resultados/evidencia.json';
  const modelo = opts.modelo ?? MODELO_EVIDENCIA_DEFAULT;
  const concurrencia = Number(opts.concurrencia ?? 4);
  const limite = opts.limite ? Number(opts.limite) : undefined;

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
  const criterios = areas.flatMap((area) => area.criteria.map((c) => c.id));
  const areaDeCriterio = new Map<string, string>();
  for (const area of areas) for (const criterio of area.criteria) areaDeCriterio.set(criterio.id, area.id);
  const ambiguos = new Set(set.criterios_ambiguos ?? []);

  console.error(`Modelo ${modelo} · ${fotos.length} fotos · ${criterios.length} criterios`);

  const porFoto: any[] = [];
  let cursor = 0;

  async function trabajador() {
    while (cursor < fotos.length) {
      const foto = fotos[cursor++];
      const bytes = readFileSync(`${fotosDir}/${foto.id}.png`);
      const base64 = bytes.toString('base64');
      try {
        const resultado = await analizarFotoConEvidencia(base64, 'image/png', criterios, { apiKey, modelo });
        const veredictos: Record<string, { verdad: Estado; obtenido: Estado; motivo: string; evidencia: string[] }> = {};
        for (const veredicto of resultado.veredictos) {
          if (ambiguos.has(veredicto.criterioId)) continue;
          veredictos[veredicto.criterioId] = {
            verdad: foto.visibles[veredicto.criterioId] ?? 'no_se_ve',
            obtenido: veredicto.estado,
            motivo: veredicto.motivo,
            evidencia: veredicto.evidencia,
          };
        }
        porFoto.push({
          id: foto.id,
          area: foto.area,
          ms: resultado.ms,
          usage: resultado.usage,
          costo: resultado.costoUsd,
          zonas: resultado.evidencia.zonas,
          iluminacion: resultado.evidencia.iluminacion,
          sinEvidencia: veredictosSinEvidencia(resultado.veredictos).map((v) => v.criterioId),
          evidencia: resultado.evidencia,
          veredictos,
        });
        console.error(`  ${foto.id} listo (${resultado.ms} ms, ${resultado.usage.total} tokens, zonas: ${resultado.evidencia.zonas.join(',') || 'ninguna'})`);
      } catch (error) {
        console.error(`  ${foto.id} FALLÓ: ${error instanceof Error ? error.message : String(error)}`);
        porFoto.push({ id: foto.id, area: foto.area, error: String(error) });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrencia, fotos.length) }, trabajador));

  // ─── Agregados por foto ───
  const cuenta = {
    total: 0,
    aciertos: 0,
    visibles: 0,
    aciertosVisibles: 0,
    noVisibles: 0,
    aciertosNoVisibles: 0,
    inventos: 0,
    falsosCumple: 0,
    sobreRigor: 0,
    ciegos: 0,
    sinEvidencia: 0,
    fotosConError: 0,
  };
  const discrepancias: any[] = [];
  const porCriterio = new Map<string, { visibles: number; aciertos: number; inventos: number; ciegos: number }>();
  const porArea = new Map<string, { visibles: number; aciertos: number }>();

  for (const foto of porFoto) {
    if (foto.error) {
      cuenta.fotosConError += 1;
      continue;
    }
    cuenta.sinEvidencia += foto.sinEvidencia.length;
    for (const [id, v] of Object.entries(foto.veredictos) as [string, any][]) {
      const area = areaDeCriterio.get(id) ?? '?';
      const c = porCriterio.get(id) ?? { visibles: 0, aciertos: 0, inventos: 0, ciegos: 0 };
      const a = porArea.get(area) ?? { visibles: 0, aciertos: 0 };
      cuenta.total += 1;
      if (v.verdad === v.obtenido) cuenta.aciertos += 1;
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
          c.inventos += 1;
          discrepancias.push({ foto: foto.id, area, criterio: id, ...v });
        }
      }
      if (v.verdad === 'no_cumple' && v.obtenido === 'cumple') cuenta.falsosCumple += 1;
      if (v.verdad === 'cumple' && v.obtenido === 'no_cumple') cuenta.sobreRigor += 1;
      if (v.verdad !== 'no_se_ve' && v.obtenido === 'no_se_ve') {
        cuenta.ciegos += 1;
        c.ciegos += 1;
      }
      porCriterio.set(id, c);
      porArea.set(area, a);
    }
  }

  const validas = porFoto.filter((f) => !f.error);
  const costoTotal = validas.reduce((s, f) => s + (f.costo ?? 0), 0);
  const msPromedio = validas.length ? Math.round(validas.reduce((s, f) => s + f.ms, 0) / validas.length) : 0;

  const resumen = {
    modelo,
    fotos: validas.length,
    fotosConError: cuenta.fotosConError,
    criteriosPorFoto: criterios.length,
    acuerdoGlobalPct: pct(cuenta.aciertos, cuenta.total),
    acuerdoVisiblesPct: pct(cuenta.aciertosVisibles, cuenta.visibles),
    acuerdoNoVisiblesPct: pct(cuenta.aciertosNoVisibles, cuenta.noVisibles),
    criteriosVisibles: cuenta.visibles,
    inventos: cuenta.inventos,
    falsosCumple: cuenta.falsosCumple,
    sobreRigor: cuenta.sobreRigor,
    ciegos: cuenta.ciegos,
    veredictosSinEvidencia: cuenta.sinEvidencia,
    msPromedio,
    costoTotalUsd: Math.round(costoTotal * 1e6) / 1e6,
    costoPorFotoUsd: validas.length ? Math.round((costoTotal / validas.length) * 1e6) / 1e6 : 0,
    porArea: Object.fromEntries(
      Array.from(porArea.entries()).map(([k, v]) => [k, { visibles: v.visibles, acuerdoVisiblesPct: pct(v.aciertos, v.visibles) }]),
    ),
    porCriterio: Object.fromEntries(
      Array.from(porCriterio.entries())
        .filter(([, v]) => v.visibles > 0)
        .map(([k, v]) => [k, { visibles: v.visibles, acuerdoPct: pct(v.aciertos, v.visibles), inventos: v.inventos, ciegos: v.ciegos }]),
    ),
  };

  // ─── Agregado por visita (fotos agrupadas por área del set) ───
  let visitas: any = undefined;
  if (opts.visitas !== 'false') {
    const grupos = new Map<string, any[]>();
    for (const foto of validas) {
      const grupo = grupos.get(foto.area) ?? [];
      grupo.push(foto);
      grupos.set(foto.area, grupo);
    }
    const detalle: any[] = [];
    const vc = { visibles: 0, aciertos: 0, inventos: 0, ciegos: 0, total: 0, aciertosTotal: 0 };
    for (const [area, fotosArea] of Array.from(grupos.entries())) {
      const agregado = agregarVisita(
        (fotosArea as any[]).map((f: any) => ({
          fotoId: f.id,
          veredictos: Object.entries(f.veredictos).map(([criterioId, v]: [string, any]) => ({
            criterioId,
            grupo: 'piso_venta' as any,
            estado: v.obtenido,
            evidencia: v.evidencia,
            motivo: v.motivo,
          })),
        })),
      );
      for (const veredicto of agregado) {
        const verdades = (fotosArea as any[]).map((f: any) => f.veredictos[veredicto.criterioId]?.verdad ?? 'no_se_ve');
        const verdad: Estado = verdades.includes('no_cumple')
          ? 'no_cumple'
          : verdades.includes('cumple')
            ? 'cumple'
            : 'no_se_ve';
        vc.total += 1;
        if (verdad === veredicto.estado) vc.aciertosTotal += 1;
        if (verdad !== 'no_se_ve') {
          vc.visibles += 1;
          if (verdad === veredicto.estado) vc.aciertos += 1;
        }
        if (verdad === 'no_se_ve' && veredicto.estado === 'no_cumple') vc.inventos += 1;
        if (verdad !== 'no_se_ve' && veredicto.estado === 'no_se_ve') vc.ciegos += 1;
        if (verdad !== veredicto.estado) {
          detalle.push({ visita: area, criterio: veredicto.criterioId, verdad, obtenido: veredicto.estado, fotos: veredicto.fotos, motivo: veredicto.motivo });
        }
      }
    }
    visitas = {
      visitas: grupos.size,
      fotosPorVisita: Math.round((validas.length / Math.max(grupos.size, 1)) * 10) / 10,
      acuerdoVisiblesPct: pct(vc.aciertos, vc.visibles),
      acuerdoTotalPct: pct(vc.aciertosTotal, vc.total),
      criteriosVisibles: vc.visibles,
      inventos: vc.inventos,
      ciegos: vc.ciegos,
      discrepancias: detalle,
    };
  }

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify({ resumen, visitas, discrepancias, porFoto }, null, 1));
  console.log(JSON.stringify(resumen, null, 1));
  if (visitas) console.log(JSON.stringify({ visitas: { ...visitas, discrepancias: visitas.discrepancias.length } }, null, 1));
  console.log(`\n${discrepancias.length} discrepancias → ${outPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
