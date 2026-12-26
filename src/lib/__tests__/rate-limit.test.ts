import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkRateLimit, resetRateLimit } from '@/lib/rate-limit';

describe('checkRateLimit', () => {
  beforeEach(() => {
    resetRateLimit();
    process.env.BBM_IP_MAX_REQUESTS = '3';
    process.env.BBM_IP_WINDOW_MINUTES = '60';
    process.env.BBM_DAILY_MAX_PHOTOS = '10';
    process.env.BBM_DAILY_MAX_REQUESTS = '100';
  });

  afterEach(() => {
    delete process.env.BBM_IP_MAX_REQUESTS;
    delete process.env.BBM_IP_WINDOW_MINUTES;
    delete process.env.BBM_DAILY_MAX_PHOTOS;
    delete process.env.BBM_DAILY_MAX_REQUESTS;
  });

  it('deja pasar hasta el tope por IP y luego bloquea', () => {
    expect(checkRateLimit('1.1.1.1', 1).allowed).toBe(true);
    expect(checkRateLimit('1.1.1.1', 1).allowed).toBe(true);
    expect(checkRateLimit('1.1.1.1', 1).allowed).toBe(true);
    const bloqueada = checkRateLimit('1.1.1.1', 1);
    expect(bloqueada.allowed).toBe(false);
    expect(bloqueada.blockedBy).toBe('ip');
    expect(bloqueada.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('no bloquea a otra IP por el abuso de una', () => {
    checkRateLimit('1.1.1.1', 1);
    checkRateLimit('1.1.1.1', 1);
    checkRateLimit('1.1.1.1', 1);
    expect(checkRateLimit('1.1.1.1', 1).allowed).toBe(false);
    expect(checkRateLimit('2.2.2.2', 1).allowed).toBe(true);
  });

  it('corta cuando la visita excede las fotos que quedan del día', () => {
    // 3 visitas de 3 fotos = 9 fotos; la cuarta pide 2 más y solo queda 1.
    for (let i = 0; i < 3; i += 1) {
      expect(checkRateLimit(`ip-${i}`, 3).allowed).toBe(true);
    }
    const bloqueada = checkRateLimit('ip-9', 2);
    expect(bloqueada.allowed).toBe(false);
    expect(bloqueada.blockedBy).toBe('daily_photos');
    expect(bloqueada.remainingPhotos).toBe(1);
  });

  it('reinicia el presupuesto al cambiar el día UTC', () => {
    const hoy = Date.parse('2026-12-18T23:00:00.000Z');
    for (let i = 0; i < 3; i += 1) checkRateLimit(`ip-${i}`, 3, hoy);
    expect(checkRateLimit('ip-9', 2, hoy).allowed).toBe(false);
    const manana = Date.parse('2026-12-19T00:05:00.000Z');
    expect(checkRateLimit('ip-9', 2, manana).allowed).toBe(true);
  });
});
