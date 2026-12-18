/**
 * Motor por evidencia — esquema de la evidencia observable
 *
 * El modelo NO juzga: describe lo que ve en la foto con este esquema fijo, y el
 * veredicto de cada criterio lo decide `reglas.ts` en código. Así cada veredicto
 * se puede explicar citando el campo de evidencia que lo produjo, y cambiar de
 * modelo no cambia el criterio, solo la descripción.
 *
 * Reglas del esquema que sostienen el diseño:
 *
 * - `zonas` lista solo las zonas del local que de verdad aparecen en cuadro. Un
 *   criterio de una zona que no está en la lista es `no_se_ve`, nunca una falla.
 * - Un campo ausente significa "no se pudo ver". Para decir "lo busqué y no
 *   está" el modelo escribe el objeto con `presente: false`; para decir "no hay
 *   ninguno" escribe la lista vacía. El código trata distinto el campo ausente
 *   (no se ve) y el `false` explícito (no está), que es justo la frontera entre
 *   no ver y acusar.
 * - Los textos son citas de lo que se alcanza a leer, sin corregir ni completar.
 */

export const ZONAS_EVIDENCIA = [
  'fachada',
  'piso_venta',
  'mostrador_caja',
  'taller',
  'bodega',
  'banos',
  'personal',
  'unidad_servicio',
] as const;

export type ZonaId = (typeof ZONAS_EVIDENCIA)[number];

export interface EvidenciaTorre {
  marca: string;
  medida: string | null;
  marcas_mezcladas: boolean | null;
  medida_unica: boolean | null;
  alineada: boolean | null;
  estable: boolean | null;
  precio_legible: boolean | null;
  etiqueta_legible: boolean | null;
  etiqueta_medida: string | null;
}

export interface EvidenciaPop {
  soporte: string;
  texto: string;
  estado: 'plano' | 'burbuja' | 'torcido' | 'incompleto';
  campana: 'vigente' | 'anterior' | 'no_se_sabe';
}

export interface EvidenciaPersona {
  zona: string;
  /** `cerca` si se distingue su ropa; `lejos` si solo se ve la silueta. */
  distancia: 'cerca' | 'lejos';
  uniforme_marca: boolean | null;
  uniforme_limpio: boolean | null;
  gafete_legible: boolean | null;
  atendiendo_cliente: boolean | null;
  epp: string[];
}

export interface EvidenciaFoto {
  /** Zonas del local que aparecen en cuadro. */
  zonas: ZonaId[];
  iluminacion: 'suficiente' | 'insuficiente' | 'dudosa';
  /** Texto del rótulo de la sucursal si se alcanza a leer; si no, null. */
  rotulo_sucursal: string | null;
  /** Textos legibles en la foto, tal cual. */
  textos: string[];

  fachada?: {
    /** `completa` si la zona entera está en cuadro; `parcial` si se ve a medias. */
    vista?: 'completa' | 'parcial';
    rotulo?: { presente: boolean; verificado_en?: string | null; texto: string | null; letras_faltantes: number | null; iluminado: boolean | null; legible: boolean | null };
    paneles?: { limpios: boolean | null; danos: string[] };
    manta?: { presente: boolean; verificado_en?: string | null; texto: string | null; estado: 'tensa' | 'arrugada' | 'rota' | 'incompleta' | null };
    manta_promociones?: { presente: boolean; verificado_en?: string | null; estado: 'tensa' | 'arrugada' | 'rota' | null; ubicacion_correcta: boolean | null };
    accesos?: { despejados: boolean | null; obstaculos: string[] };
    placa_programa?: { presente: boolean; verificado_en?: string | null; texto: string | null };
    horario?: { presente: boolean; verificado_en?: string | null; legible: boolean | null };
    banderolas?: { cantidad: number; en_pie: boolean | null; completas: boolean | null; verificado_en?: string | null };
    rejas?: { pintura_ok: boolean | null; oxido: boolean | null };
  };

  piso_venta?: {
    vista?: 'completa' | 'parcial';
    torres?: EvidenciaTorre[];
    marcas?: string[];
    premium?: { en_altura: boolean | null; frontal: boolean | null };
    medidas_distintas?: number | null;
    rines?: { presentes: boolean; verificado_en?: string | null; con_precio: boolean | null };
    corte_tecnico?: { presente: boolean; verificado_en?: string | null };
    camion?: { presente: boolean; verificado_en?: string | null };
    pop?: EvidenciaPop[];
    /** Dónde se revisó que no hubiera POP, cuando la lista va vacía. */
    pop_verificado_en?: string | null;
    garantia?: { presente: boolean; verificado_en?: string | null; legible: boolean | null };
    red_camion?: { presente: boolean; verificado_en?: string | null };
    llantas_fuera?: { hay: boolean | null; donde: string[] };
    piso?: { barrido: boolean | null; manchas: string[] };
    residuos?: { en_contenedor: boolean | null; sueltos: string[] };
    precios?: { tachados: boolean | null; corregidos_a_mano: boolean | null };
  };

  mostrador?: {
    vista?: 'completa' | 'parcial';
    ordenado?: boolean | null;
    papeleria?: boolean | null;
    objetos_personales?: boolean | null;
    precio_servicios?: { presente: boolean; verificado_en?: string | null; legible: boolean | null };
    condiciones_promo?: { presente: boolean; verificado_en?: string | null; vigencia_legible: boolean | null };
    politicas?: { presente: boolean; verificado_en?: string | null };
    area_espera?: { habilitada: boolean | null; limpia: boolean | null };
  };

  taller?: {
    vista?: 'completa' | 'parcial';
    bahias?: { despejadas: boolean | null; obstaculos: string[] };
    equipo_alineacion?: { presente: boolean; verificado_en?: string | null; usable: boolean | null };
    extintor?: { presente: boolean; verificado_en?: string | null; senalizado: boolean | null; fecha_legible: boolean | null };
    torquimetro?: { presente: boolean; verificado_en?: string | null };
    rutas?: { libres: boolean | null };
    llantas_desecho?: { apartadas: boolean | null };
    herramientas?: { en_su_lugar: boolean | null };
    piso?: { pintura_ok: boolean | null; lineas_ok: boolean | null; hoyos: boolean | null };
  };

  /** Muros y columnas aparecen en cualquier zona, por eso viven en la raíz. */
  muros?: { pintados: boolean | null; danos: string[] };

  bodega?: {
    vista?: 'completa' | 'parcial';
    torres?: Array<{ medida: string | null; estable: boolean | null; alineada: boolean | null }>;
    pasillos?: { libres: boolean | null };
    danado?: { separado: boolean | null; marcado: boolean | null };
  };

  banos?: {
    vista?: 'completa' | 'parcial'; limpios: boolean | null; insumos: boolean | null };

  personas?: EvidenciaPersona[];

  unidad_servicio?: { presente: boolean; verificado_en?: string | null; rotulada: boolean | null; estado_ok: boolean | null };
}

const ZONAS_SET = new Set<string>(ZONAS_EVIDENCIA);

function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function arr(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function obj(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/**
 * Normaliza la evidencia que devolvió el modelo. No inventa nada: lo que no
 * venga con el tipo correcto queda en `null` o ausente, y las reglas lo tratan
 * como "no se vio". Un `presente: false` solo sobrevive si el modelo lo escribió
 * como booleano.
 */
export function normalizarEvidencia(raw: unknown): EvidenciaFoto {
  const root = obj(raw) ?? {};
  const zonas = Array.isArray(root.zonas) ? root.zonas.filter((z): z is ZonaId => typeof z === 'string' && ZONAS_SET.has(z)) : [];
  const iluminacionRaw = str(root.iluminacion);
  const iluminacion = iluminacionRaw === 'suficiente' || iluminacionRaw === 'insuficiente' ? iluminacionRaw : 'dudosa';

  const ev: EvidenciaFoto = {
    zonas,
    iluminacion,
    rotulo_sucursal: str(root.rotulo_sucursal),
    textos: arr(root.textos),
  };

  const f = obj(root.fachada);
  if (f) {
    ev.fachada = {};
    const vistaFachada = str(f.vista);
    ev.fachada.vista = vistaFachada === 'completa' ? 'completa' : vistaFachada === 'parcial' ? 'parcial' : undefined;
    const rotulo = obj(f.rotulo);
    if (rotulo) {
      ev.fachada.rotulo = {
        presente: bool(rotulo.presente) ?? false,
        verificado_en: str(rotulo.verificado_en),
        texto: str(rotulo.texto),
        letras_faltantes: num(rotulo.letras_faltantes),
        iluminado: bool(rotulo.iluminado),
        legible: bool(rotulo.legible),
      };
    }
    const paneles = obj(f.paneles);
    if (paneles) ev.fachada.paneles = { limpios: bool(paneles.limpios), danos: arr(paneles.danos) };
    const manta = obj(f.manta);
    if (manta) {
      const estado = str(manta.estado);
      ev.fachada.manta = {
        presente: bool(manta.presente) ?? false,
        verificado_en: str(manta.verificado_en),
        texto: str(manta.texto),
        estado: estado === 'tensa' || estado === 'arrugada' || estado === 'rota' || estado === 'incompleta' ? estado : null,
      };
    }
    const mantaPromo = obj(f.manta_promociones);
    if (mantaPromo) {
      const estado = str(mantaPromo.estado);
      ev.fachada.manta_promociones = {
        presente: bool(mantaPromo.presente) ?? false,
        verificado_en: str(mantaPromo.verificado_en),
        estado: estado === 'tensa' || estado === 'arrugada' || estado === 'rota' ? estado : null,
        ubicacion_correcta: bool(mantaPromo.ubicacion_correcta),
      };
    }
    const accesos = obj(f.accesos);
    if (accesos) ev.fachada.accesos = { despejados: bool(accesos.despejados), obstaculos: arr(accesos.obstaculos) };
    const placa = obj(f.placa_programa);
    if (placa) ev.fachada.placa_programa = { presente: bool(placa.presente) ?? false,
        verificado_en: str(placa.verificado_en), texto: str(placa.texto) };
    const horario = obj(f.horario);
    if (horario) ev.fachada.horario = { presente: bool(horario.presente) ?? false,
        verificado_en: str(horario.verificado_en), legible: bool(horario.legible) };
    const banderolas = obj(f.banderolas);
    if (banderolas) {
      ev.fachada.banderolas = {
        cantidad: num(banderolas.cantidad) ?? 0,
        en_pie: bool(banderolas.en_pie),
        completas: bool(banderolas.completas),
        verificado_en: str(banderolas.verificado_en),
      };
    }
    const rejas = obj(f.rejas);
    if (rejas) ev.fachada.rejas = { pintura_ok: bool(rejas.pintura_ok), oxido: bool(rejas.oxido) };
  }

  const p = obj(root.piso_venta);
  if (p) {
    ev.piso_venta = {};
    const vistaPiso = str(p.vista);
    ev.piso_venta.vista = vistaPiso === 'completa' ? 'completa' : vistaPiso === 'parcial' ? 'parcial' : undefined;
    if (Array.isArray(p.torres)) {
      ev.piso_venta.torres = p.torres.map((t) => {
        const torre = obj(t) ?? {};
        return {
          marca: str(torre.marca) ?? '',
          medida: str(torre.medida),
          marcas_mezcladas: bool(torre.marcas_mezcladas),
          medida_unica: bool(torre.medida_unica),
          alineada: bool(torre.alineada),
          estable: bool(torre.estable),
          precio_legible: bool(torre.precio_legible),
          etiqueta_legible: bool(torre.etiqueta_legible),
          etiqueta_medida: str(torre.etiqueta_medida),
        };
      });
    }
    if (Array.isArray(p.marcas)) ev.piso_venta.marcas = arr(p.marcas);
    const premium = obj(p.premium);
    if (premium) ev.piso_venta.premium = { en_altura: bool(premium.en_altura), frontal: bool(premium.frontal) };
    if (p.medidas_distintas !== undefined) ev.piso_venta.medidas_distintas = num(p.medidas_distintas);
    const rines = obj(p.rines);
    if (rines) ev.piso_venta.rines = { presentes: bool(rines.presentes) ?? false, con_precio: bool(rines.con_precio) };
    const corte = obj(p.corte_tecnico);
    if (corte) ev.piso_venta.corte_tecnico = { presente: bool(corte.presente) ?? false, verificado_en: str(corte.verificado_en) };
    const camion = obj(p.camion);
    if (camion) ev.piso_venta.camion = { presente: bool(camion.presente) ?? false, verificado_en: str(camion.verificado_en) };
    if (p.pop_verificado_en !== undefined) ev.piso_venta.pop_verificado_en = str(p.pop_verificado_en);
    if (Array.isArray(p.pop)) {
      ev.piso_venta.pop = p.pop.flatMap((item) => {
        const pop = obj(item);
        if (!pop) return [];
        const estado = str(pop.estado);
        const campana = str(pop.campana);
        return [{
          soporte: str(pop.soporte) ?? '',
          texto: str(pop.texto) ?? '',
          estado: estado === 'burbuja' || estado === 'torcido' || estado === 'incompleto' ? estado : 'plano',
          campana: campana === 'vigente' || campana === 'anterior' ? campana : 'no_se_sabe',
        }];
      });
    }
    const garantia = obj(p.garantia);
    if (garantia) ev.piso_venta.garantia = { presente: bool(garantia.presente) ?? false,
        verificado_en: str(garantia.verificado_en), legible: bool(garantia.legible) };
    const redCamion = obj(p.red_camion);
    if (redCamion) ev.piso_venta.red_camion = { presente: bool(redCamion.presente) ?? false, verificado_en: str(redCamion.verificado_en) };
    const fuera = obj(p.llantas_fuera);
    if (fuera) ev.piso_venta.llantas_fuera = { hay: bool(fuera.hay), donde: arr(fuera.donde) };
    const piso = obj(p.piso);
    if (piso) ev.piso_venta.piso = { barrido: bool(piso.barrido), manchas: arr(piso.manchas) };
    const residuos = obj(p.residuos);
    if (residuos) ev.piso_venta.residuos = { en_contenedor: bool(residuos.en_contenedor), sueltos: arr(residuos.sueltos) };
    const precios = obj(p.precios);
    if (precios) ev.piso_venta.precios = { tachados: bool(precios.tachados), corregidos_a_mano: bool(precios.corregidos_a_mano) };
  }

  const m = obj(root.mostrador);
  if (m) {
    ev.mostrador = {
      vista: str(m.vista) === 'completa' ? 'completa' : str(m.vista) === 'parcial' ? 'parcial' : undefined,
      ordenado: bool(m.ordenado),
      papeleria: bool(m.papeleria),
      objetos_personales: bool(m.objetos_personales),
    };
    const precioServicios = obj(m.precio_servicios);
    if (precioServicios) ev.mostrador.precio_servicios = { presente: bool(precioServicios.presente) ?? false,
        verificado_en: str(precioServicios.verificado_en), legible: bool(precioServicios.legible) };
    const condiciones = obj(m.condiciones_promo);
    if (condiciones) ev.mostrador.condiciones_promo = { presente: bool(condiciones.presente) ?? false,
        verificado_en: str(condiciones.verificado_en), vigencia_legible: bool(condiciones.vigencia_legible) };
    const politicas = obj(m.politicas);
    if (politicas) ev.mostrador.politicas = { presente: bool(politicas.presente) ?? false, verificado_en: str(politicas.verificado_en) };
    const espera = obj(m.area_espera);
    if (espera) ev.mostrador.area_espera = { habilitada: bool(espera.habilitada), limpia: bool(espera.limpia) };
  }

  const t = obj(root.taller);
  if (t) {
    const vistaTaller = str(t.vista);
    ev.taller = { vista: vistaTaller === 'completa' ? 'completa' : vistaTaller === 'parcial' ? 'parcial' : undefined };
    const bahias = obj(t.bahias);
    if (bahias) ev.taller.bahias = { despejadas: bool(bahias.despejadas), obstaculos: arr(bahias.obstaculos) };
    const equipo = obj(t.equipo_alineacion);
    if (equipo) ev.taller.equipo_alineacion = { presente: bool(equipo.presente) ?? false,
        verificado_en: str(equipo.verificado_en), usable: bool(equipo.usable) };
    const extintor = obj(t.extintor);
    if (extintor) {
      ev.taller.extintor = {
        presente: bool(extintor.presente) ?? false,
        verificado_en: str(extintor.verificado_en),
        senalizado: bool(extintor.senalizado),
        fecha_legible: bool(extintor.fecha_legible),
      };
    }
    const torquimetro = obj(t.torquimetro);
    if (torquimetro) ev.taller.torquimetro = { presente: bool(torquimetro.presente) ?? false, verificado_en: str(torquimetro.verificado_en) };
    const rutas = obj(t.rutas);
    if (rutas) ev.taller.rutas = { libres: bool(rutas.libres) };
    const desecho = obj(t.llantas_desecho);
    if (desecho) ev.taller.llantas_desecho = { apartadas: bool(desecho.apartadas) };
    const herramientas = obj(t.herramientas);
    if (herramientas) ev.taller.herramientas = { en_su_lugar: bool(herramientas.en_su_lugar) };
    const piso = obj(t.piso);
    if (piso) ev.taller.piso = { pintura_ok: bool(piso.pintura_ok), lineas_ok: bool(piso.lineas_ok), hoyos: bool(piso.hoyos) };
  }

  const muros = obj(root.muros);
  if (muros) ev.muros = { pintados: bool(muros.pintados), danos: arr(muros.danos) };

  const b = obj(root.bodega);
  if (b) {
    const vistaBodega = str(b.vista);
    ev.bodega = { vista: vistaBodega === 'completa' ? 'completa' : vistaBodega === 'parcial' ? 'parcial' : undefined };
    if (Array.isArray(b.torres)) {
      ev.bodega.torres = b.torres.map((t2) => {
        const torre = obj(t2) ?? {};
        return { medida: str(torre.medida), estable: bool(torre.estable), alineada: bool(torre.alineada) };
      });
    }
    const pasillos = obj(b.pasillos);
    if (pasillos) ev.bodega.pasillos = { libres: bool(pasillos.libres) };
    const danado = obj(b.danado);
    if (danado) ev.bodega.danado = { separado: bool(danado.separado), marcado: bool(danado.marcado) };
  }

  const banos = obj(root.banos);
  if (banos) {
    ev.banos = {
      vista: str(banos.vista) === 'completa' ? 'completa' : str(banos.vista) === 'parcial' ? 'parcial' : undefined,
      limpios: bool(banos.limpios),
      insumos: bool(banos.insumos),
    };
  }

  if (Array.isArray(root.personas)) {
    ev.personas = root.personas.flatMap((item) => {
      const persona = obj(item);
      if (!persona) return [];
      const distancia = str(persona.distancia);
      return [{
        zona: str(persona.zona) ?? '',
        distancia: distancia === 'cerca' ? 'cerca' : 'lejos',
        uniforme_marca: bool(persona.uniforme_marca),
        uniforme_limpio: bool(persona.uniforme_limpio),
        gafete_legible: bool(persona.gafete_legible),
        atendiendo_cliente: bool(persona.atendiendo_cliente),
        epp: arr(persona.epp),
      }];
    });
  }

  const unidad = obj(root.unidad_servicio);
  if (unidad) {
    ev.unidad_servicio = {
      presente: bool(unidad.presente) ?? false,
        verificado_en: str(unidad.verificado_en),
      rotulada: bool(unidad.rotulada),
      estado_ok: bool(unidad.estado_ok),
    };
  }

  return ev;
}

/** Evidencia vacía: la foto no muestra nada. */
export function evidenciaVacia(): EvidenciaFoto {
  return { zonas: [], iluminacion: 'dudosa', rotulo_sucursal: null, textos: [] };
}
