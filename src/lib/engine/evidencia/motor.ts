/**
 * Motor por evidencia — orquestación y agregación por visita
 *
 * Una foto: una llamada que describe, reglas que deciden. Una visita: varias
 * fotos, y el veredicto por criterio se agrega entre ellas:
 *
 * - si alguna foto muestra la falla, el criterio no cumple (basta una evidencia);
 * - si ninguna la muestra pero alguna foto lo vio cumplir, cumple;
 * - solo si ninguna foto lo muestra queda en `no_se_ve`.
 *
 * Esa última regla es la que hace que varias fotos por visita valgan: un
 * criterio que una toma no alcanza a ver, otra lo cubre, y el reporte deja de
 * pedir repetición por cosas que el set completo sí muestra.
 */

import { callChat, type OpenRouterUsage } from '@/lib/engine/openrouter';
import { normalizarEvidencia, type EvidenciaFoto } from './esquema';
import { buildEvidencePrompt, buildEvidenceSystemPrompt, extraerJson, MODELO_EVIDENCIA_DEFAULT } from './prompt';
import { evaluarFoto, type Estado, type Veredicto } from './reglas';

export interface OpcionesEvidencia {
  apiKey: string;
  /** Modelo de visión que describe. Barato y durable por diseño. */
  modelo?: string;
  timeoutMs?: number;
  tipoFotoDeclarado?: string | null;
  umbralMedidas?: number;
  maxTokens?: number;
}

export interface ResultadoFotoEvidencia {
  evidencia: EvidenciaFoto;
  veredictos: Veredicto[];
  usage: OpenRouterUsage;
  costoUsd: number;
  ms: number;
  modelo: string;
  /** JSON tal cual lo devolvió el modelo, para auditar la descripción. */
  jsonCrudo: unknown;
}

export interface FotoParaAgregar {
  fotoId: string;
  veredictos: Veredicto[];
}

export interface VeredictoVisita {
  criterioId: string;
  estado: Estado;
  /** Fotos que sostienen el veredicto. */
  fotos: string[];
  motivo: string;
}

export async function analizarFotoConEvidencia(
  imageBase64: string,
  mimeType: string,
  criterios: string[],
  opciones: OpcionesEvidencia,
): Promise<ResultadoFotoEvidencia> {
  const modelo = opciones.modelo ?? MODELO_EVIDENCIA_DEFAULT;
  const dataUrl = `data:${mimeType};base64,${imageBase64}`;

  const respuesta = await callChat({
    apiKey: opciones.apiKey,
    model: modelo,
    messages: [
      { role: 'system', content: buildEvidenceSystemPrompt() },
      {
        role: 'user',
        content: [
          { type: 'text', text: buildEvidencePrompt() },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
    reasoningEffort: 'none',
    maxTokens: opciones.maxTokens ?? 4000,
    temperature: 0,
    timeoutMs: opciones.timeoutMs ?? 45000,
  });

  let crudo = extraerJson(respuesta.text);
  let uso = respuesta.usage;
  let ms = respuesta.processingTimeMs;
  let modeloUsado = respuesta.model;

  // Si la respuesta no fue JSON válido (por ejemplo, se cortó por max_tokens),
  // se repite una vez pidiendo solo el JSON, sin texto alrededor. Un segundo
  // intento cuesta menos que perder la foto.
  if (crudo === null) {
    const reintento = await callChat({
      apiKey: opciones.apiKey,
      model: modelo,
      messages: [
        { role: 'system', content: buildEvidenceSystemPrompt() },
        {
          role: 'user',
          content: [
            { type: 'text', text: `${buildEvidencePrompt()}\n\nIMPORTANTE: tu respuesta anterior no fue JSON válido. Responde solo el objeto JSON, compacto, sin claves vacías.` },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
      reasoningEffort: 'none',
      maxTokens: opciones.maxTokens ?? 4000,
      temperature: 0,
      timeoutMs: opciones.timeoutMs ?? 45000,
    });
    crudo = extraerJson(reintento.text);
    uso = {
      input: uso.input + reintento.usage.input,
      output: uso.output + reintento.usage.output,
      total: uso.total + reintento.usage.total,
      costUsd: (uso.costUsd ?? 0) + (reintento.usage.costUsd ?? 0),
    };
    ms += reintento.processingTimeMs;
    modeloUsado = reintento.model;
  }

  const evidencia = normalizarEvidencia(crudo);
  const veredictos = evaluarFoto(criterios, evidencia, {
    tipoFotoDeclarado: opciones.tipoFotoDeclarado ?? null,
    umbralMedidas: opciones.umbralMedidas,
  });

  return {
    evidencia,
    veredictos,
    usage: uso,
    costoUsd: uso.costUsd ?? 0,
    ms,
    modelo: modeloUsado,
    jsonCrudo: crudo,
  };
}

export function agregarVisita(fotos: FotoParaAgregar[]): VeredictoVisita[] {
  const porCriterio = new Map<string, VeredictoVisita>();

  for (const foto of fotos) {
    for (const veredicto of foto.veredictos) {
      const actual = porCriterio.get(veredicto.criterioId);
      if (!actual) {
        porCriterio.set(veredicto.criterioId, {
          criterioId: veredicto.criterioId,
          estado: veredicto.estado,
          fotos: veredicto.estado === 'no_se_ve' ? [] : [foto.fotoId],
          motivo: veredicto.motivo,
        });
        continue;
      }
      if (veredicto.estado === 'no_cumple') {
        // Una falla vista en cualquier foto manda sobre todo lo demás.
        if (actual.estado !== 'no_cumple') {
          actual.estado = 'no_cumple';
          actual.fotos = [foto.fotoId];
          actual.motivo = veredicto.motivo;
        } else if (!actual.fotos.includes(foto.fotoId)) {
          actual.fotos.push(foto.fotoId);
        }
        continue;
      }
      if (veredicto.estado === 'cumple' && actual.estado === 'no_se_ve') {
        actual.estado = 'cumple';
        actual.fotos = [foto.fotoId];
        actual.motivo = veredicto.motivo;
        continue;
      }
      if (veredicto.estado === 'cumple' && actual.estado === 'cumple' && !actual.fotos.includes(foto.fotoId)) {
        actual.fotos.push(foto.fotoId);
      }
    }
  }

  return Array.from(porCriterio.values());
}

/** Veredictos que afirman algo sin citar la evidencia que lo sostiene. */
export function veredictosSinEvidencia(veredictos: Veredicto[]): Veredicto[] {
  return veredictos.filter((v) => v.estado !== 'no_se_ve' && v.evidencia.length === 0);
}
