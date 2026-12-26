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
 *
 * El endpoint solo contesta cuando el motor nuevo está encendido
 * (`BBM_ENGINE_MODE=two-pass` + `OPENROUTER_API_KEY`). Si no, responde 503 con
 * `code: 'visit_disabled'` y la página se queda con el modo de una foto.
 */

import { NextRequest, NextResponse } from 'next/server';
import { analyzeVisit, type VisitPhoto } from '@/lib/engine/visit-aggregation';
import { normalizeImage } from '@/lib/engine/normalize-image';
import { MAX_VISIT_PHOTOS, visitCapabilities } from '@/lib/engine/visit-capabilities';
import { checkRateLimit } from '@/lib/rate-limit';
import { resolveVisitCache, visitCacheKey } from '@/lib/engine/visit-cache';
import { resolveDecisionVotes } from '@/lib/engine/two-pass';
import { MULTILLANTAS_MVP_CONFIG, MVP_CLIENT_ID, MVP_PHOTO_TYPES } from '@/lib/engine/mvp/multillantas-mvp-config';

export const maxDuration = 120;

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PHOTOS = MAX_VISIT_PHOTOS;
const ACCEPTED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

function normalizePhotoType(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return MVP_PHOTO_TYPES.some((type) => type.value === value) ? value : null;
}

interface RawPhoto {
  image?: unknown;
  mime_type?: unknown;
  photo_type?: unknown;
  /** Toma del recorrido que el promotor eligió para esta foto. */
  toma?: unknown;
  /** Nombre del archivo, para poder citar la foto en el detalle. */
  name?: unknown;
}

export async function POST(request: NextRequest) {
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'desconocida';
  const capabilities = visitCapabilities();
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!capabilities.visit || !apiKey) {
    return NextResponse.json(
      {
        error: 'La evaluación de una visita con varias fotos no está encendida.',
        code: 'visit_disabled',
      },
      { status: 503 },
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

  const pedidas = (body.photos as unknown[]).length;

  // Caché por visita: las mismas fotos devuelven el mismo resultado, sin volver
  // a llamar al modelo (que no es determinista). Apagada por defecto; se
  // enciende con BBM_VISIT_CACHE=on. No guarda imágenes: la llave es un hash.
  const cache = resolveVisitCache();
  const cacheKey = cache
    ? visitCacheKey({
        images: (body.photos as RawPhoto[]).map((raw) =>
          typeof raw?.image === 'string' ? raw.image.replace(/^data:[^;]+;base64,/, '') : '',
        ),
        photoTypes: (body.photos as RawPhoto[]).map((raw) => normalizePhotoType(raw?.photo_type)),
        configVersion: String(MULTILLANTAS_MVP_CONFIG.version),
        decisionModel: process.env.BBM_DECISION_MODEL || undefined,
        describeModel: process.env.BBM_DESCRIBE_MODEL || undefined,
      })
    : null;
  if (cache && cacheKey) {
    const cached = await cache.get(cacheKey);
    if (cached) {
      return NextResponse.json({ ...(cached.payload as Record<string, unknown>), cached: true });
    }
  }

  const limit = checkRateLimit(ip, pedidas);
  if (!limit.allowed) {
    const agotado = limit.blockedBy !== 'ip';
    return NextResponse.json(
      {
        error: agotado
          ? 'La prueba alcanzó su límite de uso por hoy. Intenta mañana.'
          : 'Demasiadas visitas desde este dispositivo. Intenta de nuevo más tarde.',
        limit: limit.blockedBy,
      },
      { status: agotado ? 503 : 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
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
    // El modelo de decisión rechaza fotos grandes: se reducen y se les quita
    // el EXIF aquí, no en la página, para que la API sirva con el archivo tal
    // como sale del celular.
    let normalized;
    try {
      normalized = await normalizeImage(imageBase64);
    } catch {
      return NextResponse.json(
        { error: 'Una de las fotos no se pudo leer como imagen. Toma otra.' },
        { status: 415 },
      );
    }
    photos.push({
      imageBase64: normalized.imageBase64,
      mimeType: normalized.mimeType,
      photoType: normalizePhotoType(raw.photo_type),
      toma: typeof raw.toma === 'string' ? raw.toma : null,
      name: typeof raw.name === 'string' ? raw.name : null,
    });
  }

  try {
    const visit = await analyzeVisit(photos, MULTILLANTAS_MVP_CONFIG, {
      openrouterApiKey: apiKey,
      // Si el modelo de decisión falla en una foto, esa foto se juzga con el
      // motor de una pasada y la visita sigue; sin esta llave, la visita truena.
      geminiApiKey: process.env.GOOGLE_AI_API_KEY,
      decisionModel: process.env.BBM_DECISION_MODEL || undefined,
      describeModel: process.env.BBM_DESCRIBE_MODEL || undefined,
    });
    const payload = {
      ok: true,
      photos: visit.photos.length,
      result: visit.result,
      recovered: visit.recovered,
      // Campo nuevo: qué foto produjo cada veredicto. La página no lo usa y
      // los campos de arriba quedan igual.
      photo_detail: visit.photoDetail,
      meta: {
        engine: 'engine-v3-visit',
        model: visit.photos[0]?.decisionModel,
        describe_model: visit.photos[0]?.describeModel,
        fallback_photos: visit.fallbackPhotos,
        tokens: visit.tokens,
        cost_usd: Math.round(visit.costUsd * 1e6) / 1e6,
        processing_time_ms: visit.processingTimeMs,
        config: MVP_CLIENT_ID,
        config_version: MULTILLANTAS_MVP_CONFIG.version,
        decision_votes: resolveDecisionVotes(),
        routing: visit.routing,
      },
    };
    if (cache && cacheKey) {
      await cache.set(cacheKey, { payload, createdAt: Date.now() });
    }
    return NextResponse.json(payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido';
    console.error('MVP analyze-visit failed:', message);
    return NextResponse.json(
      { error: 'No se pudo analizar la visita. Intenta de nuevo.' },
      { status: 502 },
    );
  }
}
