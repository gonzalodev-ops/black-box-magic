/**
 * Caché del resultado por visita.
 *
 * El motor de dos pasadas no es determinista: la misma visita puede dar 4
 * cumplen y 1 no cumple en una corrida y 5 y 0 en la siguiente, y la llamada de
 * decisión (`/api/v1/decisions`) no acepta temperatura ni semilla. Guardar el
 * resultado por visita es la única forma de que el cliente vea siempre lo mismo
 * para las mismas fotos.
 *
 * Qué se guarda: la llave es un hash de las fotos (orden incluido), la versión
 * del catálogo y los modelos. El valor es la respuesta completa que ya se le
 * devuelve a la página. **No se guardan las imágenes**: el hash no se puede
 * revertir y la foto nunca se escribe en ningún lado.
 *
 * Está apagada por defecto. Se enciende con `BBM_VISIT_CACHE=on`.
 *
 * El almacén de este archivo vive en la memoria del proceso: sirve mientras la
 * instancia siga caliente y no se comparte entre instancias. Para que aguante
 * reinicios y varias instancias hace falta un almacén externo (Vercel KV o
 * similar) que implemente `VisitCacheStore`; el resto del código no cambia.
 */

import { createHash } from 'node:crypto';

export interface VisitCacheEntry {
  /** El cuerpo JSON que se le devuelve a la página, tal cual. */
  payload: unknown;
  createdAt: number;
}

export interface VisitCacheStore {
  get(key: string): Promise<VisitCacheEntry | null>;
  set(key: string, entry: VisitCacheEntry): Promise<void>;
}

/** `true` solo cuando `BBM_VISIT_CACHE` vale on, 1 o true. */
export function isVisitCacheEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.BBM_VISIT_CACHE ?? '').trim().toLowerCase();
  return flag === 'on' || flag === '1' || flag === 'true';
}

export interface VisitCacheKeyInput {
  /** Base64 de cada foto, en el orden en que llegaron. */
  images: string[];
  /** Tipo declarado de cada foto, si lo hay. */
  photoTypes?: Array<string | null>;
  configVersion: string;
  decisionModel?: string;
  describeModel?: string;
}

/**
 * Llave estable: mismas fotos, mismo orden, mismo catálogo y mismos modelos dan
 * la misma llave. Cambiar cualquier cosa cambia la llave, así que un ajuste de
 * prompt o de catálogo no sirve resultados viejos.
 */
export function visitCacheKey(input: VisitCacheKeyInput): string {
  const hash = createHash('sha256');
  input.images.forEach((image, index) => {
    hash.update(input.photoTypes?.[index] ?? '-');
    hash.update('\0');
    hash.update(createHash('sha256').update(image).digest('hex'));
    hash.update('\0');
  });
  hash.update(input.configVersion);
  hash.update('\0');
  hash.update(input.decisionModel ?? '');
  hash.update('\0');
  hash.update(input.describeModel ?? '');
  return hash.digest('hex');
}

/** Almacén en memoria con tope de entradas y descarte del más viejo. */
export class MemoryVisitCache implements VisitCacheStore {
  private readonly entries = new Map<string, VisitCacheEntry>();

  constructor(private readonly maxEntries: number = 200) {}

  async get(key: string): Promise<VisitCacheEntry | null> {
    const hit = this.entries.get(key);
    if (!hit) return null;
    // Reinsertar para que el más usado quede al final.
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit;
  }

  async set(key: string, entry: VisitCacheEntry): Promise<void> {
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

/** El almacén que usa la ruta. Cambiarlo por uno externo es cambiar esta línea. */
export const visitCache: VisitCacheStore = new MemoryVisitCache();

// ─── Almacén externo (Vercel KV / Upstash por REST) ───

export interface KvRestConfig {
  /** `KV_REST_API_URL` o `UPSTASH_REDIS_REST_URL`. */
  url: string;
  /** `KV_REST_API_TOKEN` o `UPSTASH_REDIS_REST_TOKEN`. */
  token: string;
  /** Prefijo de las llaves, para no chocar con otro uso del mismo KV. */
  keyPrefix?: string;
  /** Vigencia de cada entrada. Default: 7 días. */
  ttlSeconds?: number;
  timeoutMs?: number;
}

const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Guarda el resultado en un KV compatible con Upstash por REST (el que Vercel
 * ofrece como KV). Dos comandos por visita: un GET y un SET con vigencia.
 */
export class KvVisitCache implements VisitCacheStore {
  private readonly prefix: string;
  private readonly ttl: number;
  private readonly timeoutMs: number;

  constructor(private readonly config: KvRestConfig) {
    this.prefix = config.keyPrefix ?? 'bbm:visita:';
    this.ttl = config.ttlSeconds ?? DEFAULT_TTL_SECONDS;
    this.timeoutMs = config.timeoutMs ?? 2000;
  }

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.config.token}` };
  }

  async get(key: string): Promise<VisitCacheEntry | null> {
    try {
      const response = await fetch(`${this.config.url}/get/${this.prefix}${key}`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) return null;
      const body = (await response.json()) as { result?: string | null };
      if (!body?.result) return null;
      const parsed = JSON.parse(body.result) as VisitCacheEntry;
      if (!parsed || typeof parsed.createdAt !== 'number') return null;
      return parsed;
    } catch {
      // Un KV caído no puede tumbar la evaluación: se trata como no encontrado.
      return null;
    }
  }

  async set(key: string, entry: VisitCacheEntry): Promise<void> {
    try {
      await fetch(`${this.config.url}/set/${this.prefix}${key}?EX=${this.ttl}`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(entry),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      // Igual que en `get`: guardar es una mejora, no un requisito.
    }
  }
}

/**
 * Elige el almacén: KV si está encendido y hay credenciales, memoria si no.
 * `null` cuando el guardado está apagado.
 */
export function resolveVisitCache(env: NodeJS.ProcessEnv = process.env): VisitCacheStore | null {
  if (!isVisitCacheEnabled(env)) return null;
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return new KvVisitCache({ url, token });
  return visitCache;
}
