/**
 * Límites de uso para los endpoints públicos del MVP
 *
 * Los dos endpoints de prueba (`/api/mvp/analyze` y `/api/mvp/analyze-visit`)
 * no tienen login y cada llamada cuesta inferencia pagada, así que necesitan
 * tres topes:
 *
 * 1. Por IP y ventana de tiempo: frena a quien insiste desde el mismo lugar.
 * 2. Fotos por request: ya viene en cada ruta, aquí solo se cuenta.
 * 3. Diario global: el que de verdad protege la factura, porque una IP se
 *    cambia y un tope por IP no. Cuando se agota, nadie puede llamar hasta el
 *    día siguiente (UTC).
 *
 * Todo vive en memoria del proceso: se reinicia con cada arranque en frío y no
 * se comparte entre instancias. Sirve para frenar abuso casual y para poner un
 * techo duro al gasto de una instancia; no es un sistema de cuotas.
 */

export interface RateLimitConfig {
  /** Ventana del tope por IP, en minutos. */
  windowMinutes: number;
  /** Solicitudes permitidas por IP dentro de la ventana. */
  maxPerIp: number;
  /** Fotos que se pueden procesar en total por día (UTC). */
  maxPhotosPerDay: number;
  /** Solicitudes que se pueden aceptar en total por día (UTC). */
  maxRequestsPerDay: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** `ip`, `daily_photos`, `daily_requests` o null cuando pasa. */
  blockedBy: 'ip' | 'daily_photos' | 'daily_requests' | null;
  retryAfterSeconds: number;
  /** Fotos que quedan en el presupuesto diario. */
  remainingPhotos: number;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export function rateLimitConfig(): RateLimitConfig {
  return {
    windowMinutes: envInt('BBM_IP_WINDOW_MINUTES', 60),
    maxPerIp: envInt('BBM_IP_MAX_REQUESTS', 400),
    // 1,000 fotos al día con el motor nuevo cuestan del orden de 0.37 USD; con
    // el de hoy, unos 4.80 USD. El techo por defecto deja margen para pruebas
    // reales y acota el peor caso.
    maxPhotosPerDay: envInt('BBM_DAILY_MAX_PHOTOS', 1000),
    maxRequestsPerDay: envInt('BBM_DAILY_MAX_REQUESTS', 2000),
  };
}

const hits = new Map<string, number[]>();
let day = utcDay();
let photosToday = 0;
let requestsToday = 0;

function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function rollDay(now = Date.now()): void {
  const today = utcDay(now);
  if (today !== day) {
    day = today;
    photosToday = 0;
    requestsToday = 0;
  }
}

function secondsUntilTomorrow(now = Date.now()): number {
  const end = Date.parse(`${utcDay(now)}T00:00:00.000Z`) + 24 * 60 * 60 * 1000;
  return Math.max(1, Math.ceil((end - now) / 1000));
}

/** Solo para pruebas: deja el estado como recién arrancado. */
export function resetRateLimit(): void {
  hits.clear();
  day = utcDay();
  photosToday = 0;
  requestsToday = 0;
}

/**
 * Decide si se acepta una solicitud que procesaría `photos` fotos. Si se
 * acepta, ya queda contada: no hay que volver a llamar.
 */
export function checkRateLimit(ip: string, photos = 1, now = Date.now()): RateLimitDecision {
  rollDay(now);
  const config = rateLimitConfig();
  const windowMs = config.windowMinutes * 60 * 1000;

  const recent = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
  const remainingPhotos = Math.max(0, config.maxPhotosPerDay - photosToday);

  if (recent.length >= config.maxPerIp) {
    hits.set(ip, recent);
    const oldest = recent[0];
    return {
      allowed: false,
      blockedBy: 'ip',
      retryAfterSeconds: Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000)),
      remainingPhotos,
    };
  }

  if (photosToday + photos > config.maxPhotosPerDay) {
    return {
      allowed: false,
      blockedBy: 'daily_photos',
      retryAfterSeconds: secondsUntilTomorrow(now),
      remainingPhotos,
    };
  }

  if (requestsToday + 1 > config.maxRequestsPerDay) {
    return {
      allowed: false,
      blockedBy: 'daily_requests',
      retryAfterSeconds: secondsUntilTomorrow(now),
      remainingPhotos,
    };
  }

  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 1000) {
    hits.forEach((times, key) => {
      if (times.every((t) => now - t >= windowMs)) hits.delete(key);
    });
  }
  photosToday += photos;
  requestsToday += 1;

  return {
    allowed: true,
    blockedBy: null,
    retryAfterSeconds: 0,
    remainingPhotos: Math.max(0, config.maxPhotosPerDay - photosToday),
  };
}
