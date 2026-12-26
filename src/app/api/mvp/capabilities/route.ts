/**
 * GET /api/mvp/capabilities — qué puede hacer la página del MVP aquí
 *
 * La página es una sola pantalla para el celular y no sabe, hasta preguntar,
 * si esta instalación tiene encendido el motor en dos pasadas. Con `visit:
 * true` dibuja la captura de varias fotos; con `visit: false` se queda como
 * está hoy: una foto a la vez. Así el interruptor vive en el servidor
 * (`BBM_ENGINE_MODE` + `OPENROUTER_API_KEY`) y no hay que reconstruir la
 * página para cambiar de modo.
 *
 * Sin caché: la respuesta depende del entorno de la función, no de la URL.
 */

import { NextResponse } from 'next/server';
import { visitCapabilities } from '@/lib/engine/visit-capabilities';

export const dynamic = 'force-dynamic';

export async function GET() {
  const capabilities = visitCapabilities();
  return NextResponse.json(
    {
      ok: true,
      visit: capabilities.visit,
      max_photos: capabilities.maxPhotos,
      tomas: capabilities.tomas,
      engine: capabilities.engine,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
