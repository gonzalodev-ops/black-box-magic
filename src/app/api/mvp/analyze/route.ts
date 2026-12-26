/**
 * POST /api/mvp/analyze — prueba de evaluación de fotos (MVP Multi Llantas)
 *
 * Sin login y sin cuentas: recibe una foto, la juzga con el motor v3 contra la
 * rúbrica fija de 31 criterios y devuelve el puntaje y el estado de cada
 * criterio. Pensado para que el cliente suba fotos reales desde el celular.
 *
 * Diferencias con POST /api/analyze:
 * - No pide Bearer token (es una página de prueba, no la API del producto).
 * - No lee la configuración de Supabase: usa MULTILLANTAS_MVP_CONFIG.
 * - No escribe en la base: no hay usuario, ni log, ni cliente.
 */

import { NextRequest, NextResponse } from 'next/server';
import { analyzeWithConfig } from '@/lib/engine/analyzer';
import { normalizeImage } from '@/lib/engine/normalize-image';
import { checkRateLimit } from '@/lib/rate-limit';
import {
  MULTILLANTAS_MVP_CONFIG,
  MVP_CLIENT_ID,
  MVP_PHOTO_TYPES,
} from '@/lib/engine/mvp/multillantas-mvp-config';

export const maxDuration = 60;

const MAX_BYTES = 8 * 1024 * 1024;
const ACCEPTED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

function normalizePhotoType(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const known = MVP_PHOTO_TYPES.some((type) => type.value === value);
  return known ? value : undefined;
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

  const geminiKey = process.env.GOOGLE_AI_API_KEY;
  if (!geminiKey) {
    return NextResponse.json(
      { error: 'El servicio no tiene configurada la llave del modelo.' },
      { status: 500 },
    );
  }

  let body: { image?: unknown; mime_type?: unknown; photo_type?: unknown };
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
    return NextResponse.json(
      { error: 'Formato no soportado. Usa JPG, PNG o WebP.' },
      { status: 415 },
    );
  }

  const estimatedBytes = (imageBase64.length * 3) / 4;
  if (estimatedBytes > MAX_BYTES) {
    return NextResponse.json(
      { error: 'La foto pesa más de 8 MB. Toma otra o elige una más ligera.' },
      { status: 413 },
    );
  }

  const photoType = normalizePhotoType(body.photo_type);

  // Igual que en el endpoint de visita: el modelo rechaza fotos grandes.
  let normalized;
  try {
    normalized = await normalizeImage(imageBase64);
  } catch {
    return NextResponse.json(
      { error: 'La foto no se pudo leer como imagen. Toma otra.' },
      { status: 415 },
    );
  }

  try {
    const analysis = await analyzeWithConfig(
      normalized.imageBase64,
      normalized.mimeType,
      MULTILLANTAS_MVP_CONFIG,
      geminiKey,
      {
        photoType,
        // 31 criterios en un pase: la respuesta ronda los 4k tokens de JSON y
        // con el tope de 8k el JSON se puede cortar a media respuesta.
        maxOutputTokens: 16384,
        timeoutMs: 55000,
      },
    );

    return NextResponse.json({
      ok: true,
      photo_type: photoType ?? null,
      result: analysis.result,
      meta: {
        engine: 'engine-v3',
        model: analysis.model,
        tokens: analysis.tokens,
        processing_time_ms: analysis.processing_time_ms,
        config: MVP_CLIENT_ID,
        config_version: MULTILLANTAS_MVP_CONFIG.version,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido';
    console.error('MVP analyze failed:', message);
    return NextResponse.json(
      { error: 'No se pudo analizar la foto. Intenta de nuevo.' },
      { status: 502 },
    );
  }
}
