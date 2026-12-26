/**
 * Caché del resultado por visita.
 *
 * El motor no es determinista y la llamada de decisión no acepta temperatura:
 * guardar el resultado por visita es lo único que hace que las mismas fotos den
 * siempre el mismo número. Estas pruebas cubren lo que puede romperse sin que
 * nadie lo note: que la caché se encienda sola, que la llave no confunda dos
 * visitas y que no crezca sin tope.
 */

import { describe, expect, it } from 'vitest';
import { isVisitCacheEnabled, MemoryVisitCache, visitCacheKey } from '@/lib/engine/visit-cache';

const BASE = {
  images: ['AAAA', 'BBBB'],
  photoTypes: [null, null],
  configVersion: '2026-12-18',
};

describe('isVisitCacheEnabled', () => {
  it('está apagada por defecto', () => {
    expect(isVisitCacheEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isVisitCacheEnabled({ BBM_VISIT_CACHE: '' } as NodeJS.ProcessEnv)).toBe(false);
    expect(isVisitCacheEnabled({ BBM_VISIT_CACHE: 'off' } as NodeJS.ProcessEnv)).toBe(false);
  });

  it('se enciende con on, 1 o true', () => {
    for (const value of ['on', 'ON', '1', 'true', ' true ']) {
      expect(isVisitCacheEnabled({ BBM_VISIT_CACHE: value } as NodeJS.ProcessEnv), value).toBe(true);
    }
  });
});

describe('visitCacheKey', () => {
  it('las mismas fotos dan la misma llave', () => {
    expect(visitCacheKey(BASE)).toBe(visitCacheKey({ ...BASE }));
  });

  it('cambia si cambia el orden de las fotos', () => {
    expect(visitCacheKey(BASE)).not.toBe(visitCacheKey({ ...BASE, images: ['BBBB', 'AAAA'] }));
  });

  it('cambia si cambia una foto', () => {
    expect(visitCacheKey(BASE)).not.toBe(visitCacheKey({ ...BASE, images: ['AAAA', 'BBBC'] }));
  });

  it('cambia si cambia el catálogo o los modelos', () => {
    const base = visitCacheKey(BASE);
    expect(visitCacheKey({ ...BASE, configVersion: '2026-12-25' })).not.toBe(base);
    expect(visitCacheKey({ ...BASE, decisionModel: 'otro/modelo' })).not.toBe(base);
    expect(visitCacheKey({ ...BASE, describeModel: 'otro/modelo' })).not.toBe(base);
  });

  it('distingue el tipo de foto declarado', () => {
    expect(visitCacheKey(BASE)).not.toBe(visitCacheKey({ ...BASE, photoTypes: ['facade', null] }));
  });

  it('no guarda la imagen en claro', () => {
    expect(visitCacheKey(BASE)).not.toContain('AAAA');
  });
});

describe('MemoryVisitCache', () => {
  it('guarda y devuelve por llave', async () => {
    const cache = new MemoryVisitCache(2);
    await cache.set('a', { payload: { ok: true }, createdAt: 1 });
    expect(await cache.get('a')).toEqual({ payload: { ok: true }, createdAt: 1 });
    expect(await cache.get('b')).toBeNull();
  });

  it('respeta el tope de entradas y tira la más vieja', async () => {
    const cache = new MemoryVisitCache(2);
    await cache.set('a', { payload: 1, createdAt: 1 });
    await cache.set('b', { payload: 2, createdAt: 2 });
    await cache.set('c', { payload: 3, createdAt: 3 });
    expect(cache.size).toBe(2);
    expect(await cache.get('a')).toBeNull();
    expect(await cache.get('c')).not.toBeNull();
  });
});
