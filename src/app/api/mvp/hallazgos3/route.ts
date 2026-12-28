/**
 * POST /api/mvp/hallazgos — reporte de una foto: qué corregir y qué está bien
 *
 * Sin login y sin base de datos: recibe una foto y la toma del recorrido a la
 * que pertenece, y devuelve los hallazgos de esa zona. Sustituye al veredicto
 * criterio por criterio: la pregunta al modelo es qué se ve, no si cumple.
 *
 * Los criterios de la toma viajan como referencia de qué mirar, no como una
 * lista que hay que contestar.
 */

import { NextRequest, NextResponse } from 'next/server';
import { normalizeImage } from '@/lib/engine/normalize-image';
import { checkRateLimit } from '@/lib/rate-limit';
import { runReporteFoto } from '@/lib/engine/mvp/findings';
import { MVP_TOMAS, MULTILLANTAS_MVP_CONFIG } from '@/lib/engine/mvp/multillantas-mvp-config';

export const maxDuration = 60;

const MAX_BYTES = 8 * 1024 * 1024;
const ACCEPTED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Nombres de los criterios de una toma, para usarlos como referencia. */
function criteriaDeToma(toma: string | null): string[] {
  const found = MVP_TOMAS.find((item) => item.id === toma);
  if (!found) return [];
  const byId = new Map(
    MULTILLANTAS_MVP_CONFIG.evaluationAreas.flatMap((area) =>
      area.criteria.map((criterion) => [criterion.id, criterion.name] as [string, string]),
    ),
  );
  return found.criteria.map((id) => byId.get(id) ?? id);
}

export async function POST(request: NextRequest) {
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'desconocida';
  const limit = checkRateLimit(ip, 1);
  if (!limit.allowed) {
    const agotado = limit.blockedBy !== 'ip';
    return NextResponse.json(
      {
        error: agotado
          ? 'La prueba alcanzó su límite de uso por hoy. Intenta mañana.'
          : 'Demasiadas fotos desde este dispositivo. Intenta de nuevo más tarde.',
        limit: limit.blockedBy,
      },
      { status: agotado ? 503 : 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
    );
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: 'El servicio no tiene configurada la llave del modelo.' },
      { status: 500 },
    );
  }

  let body: { image?: unknown; mime_type?: unknown; toma?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  if (typeof body.image !== 'string' || body.image.length === 0) {
    return NextResponse.json({ error: 'Falta la foto.' }, { status: 400 });
  }

  let imageBase64 = body.image;
  let mimeType = typeof body.mime_type === 'string' ? body.mime_type : 'image/jpeg';
  const dataUrl = imageBase64.match(/^data:([^;]+);base64,(.+)$/);
  if (dataUrl) {
    mimeType = mimeType || dataUrl[1];
    imageBase64 = dataUrl[2];
  }

  if (!ACCEPTED_MIME.has(mimeType)) {
    return NextResponse.json({ error: 'Formato no soportado. Usa JPG, PNG o WebP.' }, { status: 415 });
  }
  if ((imageBase64.length * 3) / 4 > MAX_BYTES) {
    return NextResponse.json(
      { error: 'La foto pesa más de 8 MB. Toma otra o elige una más ligera.' },
      { status: 413 },
    );
  }

  const toma = typeof body.toma === 'string' ? body.toma : null;

  let normalized;
  try {
    normalized = await normalizeImage(imageBase64);
  } catch {
    return NextResponse.json({ error: 'La foto no se pudo leer como imagen. Toma otra.' }, { status: 415 });
  }

  try {
    const reporte = await runReporteFoto(
      normalized.imageBase64,
      normalized.mimeType,
      criteriaDeToma(toma),
      {
        apiKey,
        model: process.env.BBM_DESCRIBE_MODEL || undefined,
        timeoutMs: 40000,
        estricto: true,
      },
    );
    return NextResponse.json({
      ok: true,
      toma,
      zona_ok: reporte.zonaOk,
      corregir: reporte.corregir,
      bien: reporte.bien,
      inventario: reporte.inventario,
      meta: {
        engine: 'mvp-hallazgos-estricto',
        model: reporte.model,
        processing_time_ms: reporte.processingTimeMs,
        cost_usd: Math.round(reporte.costUsd * 1e6) / 1e6,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido';
    console.error('MVP hallazgos failed:', message);
    return NextResponse.json(
      { error: 'No se pudo evaluar la foto. Intenta de nuevo.' },
      { status: 502 },
    );
  }
}
