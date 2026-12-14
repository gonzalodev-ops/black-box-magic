import { describe, it, expect } from 'vitest';
import {
  normalizeStoreName,
  normalizeSourceRef,
  storeNameFromIncidence,
  visitIdentityFromCapture,
} from '@/lib/visits/keys';

describe('normalizeStoreName', () => {
  it('recorta y baja a minúsculas, igual que lower(btrim()) en la migración', () => {
    expect(normalizeStoreName('  Soriana Centro  ')).toBe('soriana centro');
  });

  it('no colapsa espacios internos: dos textos distintos siguen distintos', () => {
    expect(normalizeStoreName('Soriana  Centro')).toBe('soriana  centro');
    expect(normalizeStoreName('Soriana Centro')).toBe('soriana centro');
  });

  it('devuelve null cuando no queda texto', () => {
    expect(normalizeStoreName(null)).toBeNull();
    expect(normalizeStoreName(undefined)).toBeNull();
    expect(normalizeStoreName('   ')).toBeNull();
  });

  it('conserva acentos y puntuación (la base tampoco los quita)', () => {
    expect(normalizeStoreName('Suc. Querétaro #12')).toBe('suc. querétaro #12');
  });
});

describe('normalizeSourceRef', () => {
  it('normaliza el UUID de la captura', () => {
    expect(normalizeSourceRef('  B0000000-0000-0000-0000-0000000000AA '))
      .toBe('b0000000-0000-0000-0000-0000000000aa');
  });

  it('devuelve null para vacíos', () => {
    expect(normalizeSourceRef('')).toBeNull();
    expect(normalizeSourceRef(null)).toBeNull();
  });
});

describe('storeNameFromIncidence', () => {
  it('rechaza el texto de tienda cuando es el nombre del promotor', () => {
    expect(storeNameFromIncidence({
      store_name: 'GALINDO RAMOS PATRICIA',
      promoter_name: 'GALINDO RAMOS PATRICIA',
    })).toBeNull();
  });

  it('rechaza también si solo cambian mayúsculas o espacios', () => {
    expect(storeNameFromIncidence({
      store_name: ' galindo ramos patricia ',
      promoter_name: 'GALINDO RAMOS PATRICIA',
    })).toBeNull();
  });

  it('acepta un texto de tienda real', () => {
    expect(storeNameFromIncidence({
      store_name: 'SORIANA CENTRO',
      promoter_name: 'SOTO MARIA',
    })).toBe('soriana centro');
  });

  it('acepta el texto cuando no hay promotor con qué comparar', () => {
    expect(storeNameFromIncidence({
      store_name: 'Walmart Norte',
      promoter_name: null,
    })).toBe('walmart norte');
  });

  it('ignora vacíos', () => {
    expect(storeNameFromIncidence({ store_name: '  ', promoter_name: 'X' })).toBeNull();
    expect(storeNameFromIncidence({ store_name: null, promoter_name: null })).toBeNull();
  });
});

describe('visitIdentityFromCapture', () => {
  const capture = {
    client_id: 'c0000000-0000-0000-0000-000000000001',
    ubiqo_grupo: 'B0000000-0000-0000-0000-000000000001',
    ubiqo_alias: 'GALINDO RAMOS PATRICIA',
    photo_captured_at: '2026-06-01T15:00:00Z',
  };

  it('resuelve cliente, referencia normalizada, fecha y auditor', () => {
    expect(visitIdentityFromCapture(capture)).toEqual({
      client_id: 'c0000000-0000-0000-0000-000000000001',
      source_ref: 'b0000000-0000-0000-0000-000000000001',
      visited_at: '2026-06-01T15:00:00Z',
      auditor: 'GALINDO RAMOS PATRICIA',
    });
  });

  it('cae a created_at cuando la foto no trae fecha', () => {
    expect(visitIdentityFromCapture({
      ...capture,
      photo_captured_at: null,
      created_at: '2026-06-04T09:00:00Z',
    })?.visited_at).toBe('2026-06-04T09:00:00Z');
  });

  it('no crea visita sin cliente (tenant sin resolver)', () => {
    expect(visitIdentityFromCapture({ ...capture, client_id: null })).toBeNull();
  });

  it('no crea visita sin grupo de captura', () => {
    expect(visitIdentityFromCapture({ ...capture, ubiqo_grupo: null })).toBeNull();
    expect(visitIdentityFromCapture({ ...capture, ubiqo_grupo: '  ' })).toBeNull();
  });

  it('deja el auditor en null cuando viene vacío', () => {
    expect(visitIdentityFromCapture({ ...capture, ubiqo_alias: '   ' })?.auditor).toBeNull();
    expect(visitIdentityFromCapture({ ...capture, ubiqo_alias: null })?.auditor).toBeNull();
  });
});
