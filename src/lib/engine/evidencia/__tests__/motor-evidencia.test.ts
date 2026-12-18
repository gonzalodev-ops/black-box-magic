import { describe, expect, it } from 'vitest';
import { MULTILLANTAS_MVP_CONFIG } from '@/lib/engine/mvp/multillantas-mvp-config';
import { evidenciaVacia, normalizarEvidencia, type EvidenciaFoto } from '@/lib/engine/evidencia/esquema';
import { CRITERIO_A_GRUPO, MOTIVO_NO_FOTO } from '@/lib/engine/evidencia/zonas';
import { CRITERIOS_CON_REGLA, evaluarCriterio, evaluarFoto } from '@/lib/engine/evidencia/reglas';
import { agregarVisita, veredictosSinEvidencia } from '@/lib/engine/evidencia/motor';
import { extraerJson } from '@/lib/engine/evidencia/prompt';

const CRITERIOS = MULTILLANTAS_MVP_CONFIG.evaluationAreas.flatMap((area) =>
  area.criteria.map((criterion) => criterion.id),
);

function evidencia(parcial: Partial<EvidenciaFoto>): EvidenciaFoto {
  return { ...evidenciaVacia(), ...parcial };
}

describe('catálogo reagrupado por zona', () => {
  it('asigna cada criterio del catálogo a exactamente un grupo', () => {
    const sinGrupo = CRITERIOS.filter((id) => !CRITERIO_A_GRUPO[id]);
    expect(sinGrupo).toEqual([]);
    const sobran = Object.keys(CRITERIO_A_GRUPO).filter((id) => !CRITERIOS.includes(id));
    expect(sobran).toEqual([]);
  });

  it('tiene una regla para cada criterio que se juzga con foto', () => {
    const conRegla = new Set(CRITERIOS_CON_REGLA);
    const faltantes = CRITERIOS.filter(
      (id) => CRITERIO_A_GRUPO[id] !== 'no_foto' && !conRegla.has(id),
    );
    expect(faltantes).toEqual([]);
  });

  it('los criterios que no se resuelven con foto siempre salen no_se_ve con motivo', () => {
    const noFoto = CRITERIOS.filter((id) => CRITERIO_A_GRUPO[id] === 'no_foto');
    expect(noFoto).toHaveLength(6);
    for (const id of noFoto) {
      const veredicto = evaluarCriterio(id, evidencia({ zonas: ['piso_venta', 'taller', 'fachada'] }));
      expect(veredicto.estado).toBe('no_se_ve');
      expect(veredicto.motivo).toBe(MOTIVO_NO_FOTO[id]);
    }
  });
});

describe('reglas: zona fuera de cuadro', () => {
  it('un criterio de una zona que no está en cuadro es no_se_ve, no falla', () => {
    const veredicto = evaluarCriterio('torres_alineadas', evidencia({ zonas: ['fachada'] }));
    expect(veredicto.estado).toBe('no_se_ve');
    expect(veredicto.evidencia).toEqual([]);
  });

  it('con la zona en cuadro pero sin dato, sigue siendo no_se_ve', () => {
    const veredicto = evaluarCriterio('torres_alineadas', evidencia({ zonas: ['piso_venta'] }));
    expect(veredicto.estado).toBe('no_se_ve');
  });
});

describe('reglas: ausencia explícita contra dato ausente', () => {
  it('presente:false es falla; campo ausente es no_se_ve', () => {
    const conFalta = evaluarCriterio(
      'extintor_vigente',
      evidencia({
        zonas: ['taller'],
        taller: {
          vista: 'completa',
          extintor: { presente: false, verificado_en: 'la pared junto a la puerta', senalizado: null, fecha_legible: null },
        },
      }),
    );
    expect(conFalta.estado).toBe('no_cumple');
    expect(conFalta.evidencia).toContain('taller.extintor.presente=false');

    const sinDato = evaluarCriterio('extintor_vigente', evidencia({ zonas: ['taller'], taller: { vista: 'completa' } }));
    expect(sinDato.estado).toBe('no_se_ve');

    // Con la zona a medias, la ausencia no se puede afirmar: es no_se_ve.
    const sinVerificacion = evaluarCriterio(
      'extintor_vigente',
      evidencia({ zonas: ['taller'], taller: { vista: 'parcial', extintor: { presente: false, senalizado: null, fecha_legible: null } } }),
    );
    expect(sinVerificacion.estado).toBe('no_se_ve');
  });

  it('lista vacía de POP es falla; POP ausente es no_se_ve', () => {
    const vacio = evaluarCriterio(
      'pop_campana_mes',
      evidencia({ zonas: ['piso_venta'], piso_venta: { vista: 'completa', pop: [], pop_verificado_en: 'paredes y vitrina' } }),
    );
    expect(vacio.estado).toBe('no_cumple');
    const ausente = evaluarCriterio('pop_campana_mes', evidencia({ zonas: ['piso_venta'], piso_venta: {} }));
    expect(ausente.estado).toBe('no_se_ve');
  });
});

describe('reglas: veredictos con evidencia', () => {
  it('torres alineadas cita la evidencia de las torres', () => {
    const veredicto = evaluarCriterio(
      'torres_alineadas',
      evidencia({
        zonas: ['piso_venta'],
        piso_venta: {
          torres: [
            { marca: 'Michelin', medida: '205/55R16', marcas_mezcladas: false, medida_unica: true, alineada: true, estable: true, precio_legible: true, etiqueta_legible: true, etiqueta_medida: '205/55R16' },
          ],
        },
      }),
    );
    expect(veredicto.estado).toBe('cumple');
    expect(veredicto.evidencia.length).toBeGreaterThan(0);
  });

  it('una torre inclinada tumba el criterio y lo dice', () => {
    const veredicto = evaluarCriterio(
      'torres_alineadas',
      evidencia({
        zonas: ['piso_venta'],
        piso_venta: {
          torres: [
            { marca: 'Michelin', medida: null, marcas_mezcladas: false, medida_unica: true, alineada: false, estable: true, precio_legible: true, etiqueta_legible: true, etiqueta_medida: null },
          ],
        },
      }),
    );
    expect(veredicto.estado).toBe('no_cumple');
    expect(veredicto.motivo).toContain('1 de 1');
  });

  it('la iluminación se juzga siempre, sin importar la zona', () => {
    expect(evaluarCriterio('iluminacion_suficiente', evidencia({ iluminacion: 'insuficiente' })).estado).toBe('no_cumple');
    expect(evaluarCriterio('iluminacion_suficiente', evidencia({ iluminacion: 'suficiente' })).estado).toBe('cumple');
    expect(evaluarCriterio('iluminacion_suficiente', evidencia({ iluminacion: 'dudosa' })).estado).toBe('no_se_ve');
  });

  it('la sucursal se identifica por el rótulo', () => {
    expect(evaluarCriterio('sucursal_identificable', evidencia({ rotulo_sucursal: 'MULTI LLANTAS NIETO' })).estado).toBe('cumple');
    expect(evaluarCriterio('sucursal_identificable', evidencia({ rotulo_sucursal: null })).estado).toBe('no_se_ve');
  });

  it('ningún veredicto que afirma algo queda sin evidencia', () => {
    const ev = evidencia({
      zonas: ['fachada', 'piso_venta', 'mostrador_caja', 'taller', 'bodega'],
      iluminacion: 'suficiente',
      rotulo_sucursal: 'MULTI LLANTAS NIETO',
      fachada: {
        rotulo: { presente: true, texto: 'MULTI LLANTAS NIETO', letras_faltantes: 0, iluminado: true, legible: true },
        paneles: { limpios: true, danos: [] },
        accesos: { despejados: true, obstaculos: [] },
        banderolas: { cantidad: 2, en_pie: true, completas: true },
      },
      piso_venta: {
        torres: [
          { marca: 'Michelin', medida: '205/55R16', marcas_mezcladas: false, medida_unica: true, alineada: true, estable: true, precio_legible: true, etiqueta_legible: true, etiqueta_medida: '205/55R16' },
        ],
        marcas: ['Michelin', 'BFGoodrich', 'Uniroyal'],
        piso: { barrido: true, manchas: [] },
      },
      taller: { bahias: { despejadas: true, obstaculos: [] } },
    });
    const veredictos = evaluarFoto(CRITERIOS, ev);
    expect(veredictosSinEvidencia(veredictos)).toEqual([]);
  });
});

describe('normalización de la evidencia', () => {
  it('basura del modelo se convierte en evidencia vacía, no en fallas', () => {
    const ev = normalizarEvidencia({ zonas: ['zona_inventada'], iluminacion: 'regular', fachada: 'no' });
    expect(ev.zonas).toEqual([]);
    expect(ev.iluminacion).toBe('dudosa');
    expect(ev.fachada).toBeUndefined();
  });

  it('extraerJson tolera cercas de markdown y texto alrededor', () => {
    expect(extraerJson('```json\n{"zonas":["taller"]}\n```')).toEqual({ zonas: ['taller'] });
    expect(extraerJson('Aquí va: {"zonas":[]} listo')).toEqual({ zonas: [] });
    expect(extraerJson('sin json')).toBeNull();
  });
});

describe('agregación por visita', () => {
  it('una falla en cualquier foto manda; no_se_ve solo si ninguna foto lo vio', () => {
    const v = (criterioId: string, estado: 'cumple' | 'no_cumple' | 'no_se_ve') => ({
      criterioId,
      grupo: 'piso_venta' as const,
      estado,
      evidencia: estado === 'no_se_ve' ? [] : ['x'],
      motivo: 'm',
    });
    const agregado = agregarVisita([
      { fotoId: 'f1', veredictos: [v('a', 'cumple'), v('b', 'no_se_ve'), v('c', 'no_se_ve')] },
      { fotoId: 'f2', veredictos: [v('a', 'no_se_ve'), v('b', 'no_cumple'), v('c', 'no_se_ve')] },
      { fotoId: 'f3', veredictos: [v('a', 'no_se_ve'), v('b', 'no_se_ve'), v('c', 'cumple')] },
    ]);
    const porId = new Map(agregado.map((x) => [x.criterioId, x]));
    expect(porId.get('a')?.estado).toBe('cumple');
    expect(porId.get('a')?.fotos).toEqual(['f1']);
    expect(porId.get('b')?.estado).toBe('no_cumple');
    expect(porId.get('c')?.estado).toBe('cumple');
  });
});
