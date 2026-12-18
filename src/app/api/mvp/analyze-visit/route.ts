/**
 * POST /api/mvp/analyze-visit — evaluación de una visita con varias fotos
 *
 * Recibe de 1 a 5 fotos del mismo punto de venta (cada una con su tipo, si se
 * conoce), juzga cada una con el motor en dos pasadas y devuelve UN resultado:
 * los veredictos agregados y el puntaje calculado una sola vez sobre lo
 * agregado.
 *
 * Regla de agregación: una falla en cualquier foto manda; si ninguna falla y
 * alguna cumple, cumple; solo queda "no se ve" cuando ninguna foto lo muestra.
 *
 * Igual que /api/mvp/analyze: sin login, sin base de datos, rúbrica fija.
 */

import { NextRequest, NextResponse } from 'next/server';
import { analyzeVisit, type VisitPhoto } from '@/lib/engine/visit-aggregation';
import { MULTILLANTAS_MVP_CONFIG, MVP_CLIENT_ID, MVP_PHOTO_TYPES } from '@/lib/engine/mvp/multillantas-mvp-config';

export const maxDuration = 120;

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PHOTOS = 5;
const ACCEPTED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 30;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 500) {
    hits.forEach((times, key) => {
      if (times.every((t) => now - t >= WINDOW_MS)) hits.delete(key);
    });
  }
  return false;
}

function normalizePhotoType(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return MVP_PHOTO_TYPES.some((type) => type.value === value) ? value : null;
}

interface RawPhoto {
  image?: unknown;
  mime_type?: unknown;
  photo_type?: unknown;
}

export async function POST(request: NextRequest) {
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'desconocida';
  if (rateLimited(ip)) {
    return NextResponse.json(
      { error: 'Demasiadas visitas desde este dispositivo. Intenta de nuevo en una hora.' },
      { status: 429 },
    );
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: 'El servicio no tiene configurada la llave del modelo.' },
      { status: 500 },
    );
  }

  let body: { photos?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  if (!Array.isArray(body.photos) || body.photos.length === 0) {
    return NextResponse.json({ error: 'Falta la lista de fotos de la visita.' }, { status: 400 });
  }
  if (body.photos.length > MAX_PHOTOS) {
    return NextResponse.json(
      { error: `Una visita admite hasta ${MAX_PHOTOS} fotos.` },
      { status: 400 },
    );
  }

  const photos: VisitPhoto[] = [];
  for (const raw of body.photos as RawPhoto[]) {
    if (typeof raw?.image !== 'string' || raw.image.length === 0) {
      return NextResponse.json({ error: 'Una de las fotos viene vacía.' }, { status: 400 });
    }
    let imageBase64 = raw.image;
    let mimeType = typeof raw.mime_type === 'string' ? raw.mime_type : 'image/jpeg';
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
    if ((imageBase64.length * 3) / 4 > MAX_BYTES) {
      return NextResponse.json(
        { error: 'Una foto pesa más de 8 MB. Toma otra o elige una más ligera.' },
        { status: 413 },
      );
    }
    photos.push({ imageBase64, mimeType, photoType: normalizePhotoType(raw.photo_type) });
  }

  try {
    const visit = await analyzeVisit(photos, MULTILLANTAS_MVP_CONFIG, { apiKey });
    return NextResponse.json({
      ok: true,
      photos: visit.photos.length,
      result: visit.result,
      recovered: visit.recovered,
      meta: {
        engine: 'engine-v3-visit',
        model: visit.photos[0]?.decisionModel,
        describe_model: visit.photos[0]?.describeModel,
        tokens: visit.tokens,
        cost_usd: Math.round(visit.costUsd * 1e6) / 1e6,
        processing_time_ms: visit.processingTimeMs,
        config: MVP_CLIENT_ID,
        config_version: MULTILLANTAS_MVP_CONFIG.version,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido';
    console.error('MVP analyze-visit failed:', message);
    return NextResponse.json(
      { error: 'No se pudo analizar la visita. Intenta de nuevo.' },
      { status: 502 },
    );
  }
}
