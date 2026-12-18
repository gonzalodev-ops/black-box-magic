/**
 * Motor por evidencia — reglas deterministas
 *
 * Cada criterio del catálogo tiene una regla: una función pura que lee la
 * evidencia observada y decide `cumple` / `no_cumple` / `no_se_ve`. El modelo
 * nunca decide; solo describe. Eso da tres cosas:
 *
 * 1. **Auditoría.** Todo veredicto cita el campo de evidencia que lo produjo
 *    (`evidencia`), así que se puede explicar sin volver a llamar al modelo.
 * 2. **Estabilidad.** Cambiar de modelo cambia la descripción, no el criterio.
 * 3. **Costo.** Una llamada corta por foto en vez de 64 preguntas.
 *
 * Frontera que sostiene todo el diseño: un campo ausente es "no se vio" y sale
 * `no_se_ve`; un `presente: false` explícito es "lo busqué y no está" y puede
 * salir `no_cumple`. Las reglas nunca convierten ausencia de dato en falla.
 */

import type { EvidenciaFoto } from './esquema';
import { CRITERIO_A_GRUPO, MOTIVO_NO_FOTO, NOMBRE_ZONA, type GrupoCriterio } from './zonas';

export type Estado = 'cumple' | 'no_cumple' | 'no_se_ve';

export interface Veredicto {
  criterioId: string;
  grupo: GrupoCriterio;
  estado: Estado;
  /** Campos de evidencia que sostienen el veredicto. Vacío solo en no_se_ve. */
  evidencia: string[];
  /** Una línea en español que explica el veredicto. */
  motivo: string;
}

export interface ContextoFoto {
  /** Tipo de foto declarado por el usuario, si lo hay. */
  tipoFotoDeclarado?: string | null;
  /** Umbral de medidas distintas para dar por surtido el piso. */
  umbralMedidas?: number;
}

type Regla = (ev: EvidenciaFoto, ctx: ContextoFoto) => { estado: Estado; evidencia: string[]; motivo: string };

const OK = (evidencia: string[], motivo: string) => ({ estado: 'cumple' as Estado, evidencia, motivo });
const FALLA = (evidencia: string[], motivo: string) => ({ estado: 'no_cumple' as Estado, evidencia, motivo });
const CIEGO = (motivo: string) => ({ estado: 'no_se_ve' as Estado, evidencia: [] as string[], motivo });

/** `null`/`undefined` → `null`; el valor booleano tal cual. */
function b(value: boolean | null | undefined): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function normalizarMedida(texto: string): string {
  return texto.replace(/[^0-9a-z]/gi, '').toLowerCase();
}

function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function incluyeMarca(marcas: string[], marca: string): boolean {
  return marcas.some((m) => normalizar(m).includes(marca));
}

// ─── Reglas por criterio ───

const REGLAS: Record<string, Regla> = {
  // ─── Fachada ───
  rotulo_principal: (ev) => {
    const r = ev.fachada?.rotulo;
    if (!r) return CIEGO('No se distingue el rótulo en la foto.');
    if (r.presente === false) {
      if (!ausenciaVerificada(r)) return CIEGO('No se alcanza a ver si el rótulo está: no se dice dónde se revisó.');
      return FALLA(['fachada.rotulo.presente=false'], `La fachada no tiene rótulo donde se revisó (${r.verificado_en}).`);
    }
    if ((r.letras_faltantes ?? 0) > 0) {
      return FALLA(
        ['fachada.rotulo.letras_faltantes'],
        `Al rótulo le faltan ${r.letras_faltantes} letra(s)${r.texto ? `: se lee «${r.texto}»` : ''}.`,
      );
    }
    if (r.legible === false) return CIEGO('El rótulo está en cuadro pero no se alcanza a leer.');
    return OK(['fachada.rotulo'], 'El rótulo se ve completo y legible.');
  },

  fachada_limpia: (ev) => {
    const p = ev.fachada?.paneles;
    if (!p) return CIEGO('No se distingue el estado de los paneles de la fachada.');
    if (p.danos.length > 0) {
      return FALLA(['fachada.paneles.danos'], `La fachada muestra ${p.danos.join(', ')}.`);
    }
    if (b(p.limpios) === false) return FALLA(['fachada.paneles.limpios=false'], 'Los paneles de la fachada se ven sucios.');
    if (b(p.limpios) === true) return OK(['fachada.paneles.limpios'], 'Los paneles de la fachada se ven limpios y sin daño.');
    return CIEGO('No se alcanza a juzgar la limpieza de la fachada.');
  },

  manta_campana_vigente: (ev) => {
    const m = ev.fachada?.manta;
    if (!m) return CIEGO('No se distingue una manta de campaña.');
    if (m.presente === false) {
      if (!ausenciaVerificada(m)) return CIEGO('No se alcanza a ver si hay manta de campaña.');
      return FALLA(['fachada.manta.presente=false'], `No hay manta de campaña donde se revisó (${m.verificado_en}).`);
    }
    if (m.estado === 'rota' || m.estado === 'incompleta') {
      return FALLA(['fachada.manta.estado'], `La manta de campaña está ${m.estado}${m.texto ? `: «${m.texto}»` : ''}.`);
    }
    if (m.estado === 'arrugada') return CIEGO('La manta tiene pliegues; en una toma general no se distingue si está mal instalada.');
    if (m.estado === 'tensa') return OK(['fachada.manta.estado'], 'La manta de campaña está tensa y completa.');
    return CIEGO('No se alcanza a juzgar el estado de la manta.');
  },

  accesos_despejados: (ev) => {
    const a = ev.fachada?.accesos;
    if (!a) return CIEGO('No se ve el acceso ni el estacionamiento.');
    if (a.obstaculos.length > 0) {
      return FALLA(['fachada.accesos.obstaculos'], `Hay ${a.obstaculos.join(', ')} en el acceso.`);
    }
    if (b(a.despejados) === true) return OK(['fachada.accesos.despejados'], 'El acceso y el estacionamiento están despejados.');
    if (b(a.despejados) === false) return FALLA(['fachada.accesos.despejados=false'], 'El acceso está bloqueado.');
    return CIEGO('No se alcanza a juzgar el acceso.');
  },

  identidad_programa: (ev) => {
    const p = ev.fachada?.placa_programa;
    if (!p) return CIEGO('No se distingue la placa del programa.');
    if (p.presente === false) {
      if (!ausenciaVerificada(p)) return CIEGO('No se alcanza a ver si está la placa del programa.');
      return FALLA(['fachada.placa_programa.presente=false'], `No hay placa del programa donde se revisó (${p.verificado_en}).`);
    }
    return OK(['fachada.placa_programa'], `La placa del programa está a la vista${p.texto ? `: «${p.texto}»` : ''}.`);
  },

  horario_telefono: (ev) => {
    const h = ev.fachada?.horario;
    if (!h) return CIEGO('No se distingue el letrero de horario y teléfono.');
    if (h.presente === false) {
      if (!ausenciaVerificada(h)) return CIEGO('No se alcanza a ver si está el letrero de horario.');
      return FALLA(['fachada.horario.presente=false'], `No hay letrero de horario donde se revisó (${h.verificado_en}).`);
    }
    if (h.legible === false) return FALLA(['fachada.horario.legible=false'], 'El letrero de horario está pero no se lee.');
    if (h.legible === true) return OK(['fachada.horario.legible'], 'El horario y el teléfono se leen.');
    return CIEGO('No se alcanza a juzgar si el horario es legible.');
  },

  banderolas: (ev) => {
    const bd = ev.fachada?.banderolas;
    if (!bd) return CIEGO('No se ven banderolas ni promocionales de piso.');
    if (bd.cantidad === 0) {
      if (!bd.verificado_en) return CIEGO('No se alcanza a ver si hay banderolas.');
      return FALLA(['fachada.banderolas.cantidad=0'], `No hay banderolas donde se revisó (${bd.verificado_en}).`);
    }
    if (b(bd.en_pie) === false) return FALLA(['fachada.banderolas.en_pie=false'], 'Las banderolas están caídas.');
    if (b(bd.completas) === false) return FALLA(['fachada.banderolas.completas=false'], 'Las banderolas están incompletas.');
    if (b(bd.en_pie) === true && b(bd.completas) === true) {
      return OK(['fachada.banderolas'], `${bd.cantidad} banderola(s) en pie y completas.`);
    }
    return CIEGO('No se alcanza a juzgar el estado de las banderolas.');
  },

  manta_promociones_correcta: (ev) => {
    const m = ev.fachada?.manta_promociones;
    if (!m) return CIEGO('No se distingue la manta de promociones.');
    if (m.presente === false) {
      if (!ausenciaVerificada(m)) return CIEGO('No se alcanza a ver si hay manta de promociones.');
      return FALLA(['fachada.manta_promociones.presente=false'], `No hay manta de promociones donde se revisó (${m.verificado_en}).`);
    }
    if (m.estado === 'rota' || m.estado === 'arrugada') {
      return FALLA(['fachada.manta_promociones.estado'], `La manta de promociones está ${m.estado}.`);
    }
    if (b(m.ubicacion_correcta) === false) return FALLA(['fachada.manta_promociones.ubicacion_correcta=false'], 'La manta de promociones no está en su lugar.');
    if (m.estado === 'tensa' && b(m.ubicacion_correcta) === true) {
      return OK(['fachada.manta_promociones'], 'La manta de promociones está tensa y en su lugar.');
    }
    return CIEGO('No se alcanza a juzgar la manta de promociones.');
  },

  rejas_portones: (ev) => {
    const r = ev.fachada?.rejas;
    if (!r) return CIEGO('No se ven rejas ni portones.');
    if (b(r.oxido) === true) return FALLA(['fachada.rejas.oxido=true'], 'Las rejas o portones tienen óxido.');
    if (b(r.pintura_ok) === false) return FALLA(['fachada.rejas.pintura_ok=false'], 'La pintura de rejas o portones está mal.');
    if (b(r.pintura_ok) === true) return OK(['fachada.rejas.pintura_ok'], 'Rejas y portones se ven pintados y sin óxido.');
    return CIEGO('No se alcanza a juzgar rejas y portones.');
  },

  // ─── Piso de venta ───
  torres_alineadas: (ev) => {
    const torres = ev.piso_venta?.torres;
    if (!torres || torres.length === 0) return CIEGO('No se ven torres de llantas.');
    const malas = torres.filter((t) => t.alineada === false || t.estable === false);
    if (malas.length > 0) {
      return FALLA(['piso_venta.torres[].alineada/estable'], `${malas.length} de ${torres.length} torre(s) se ven inclinadas o inestables.`);
    }
    const juzgadas = torres.filter((t) => t.alineada === true && t.estable === true);
    if (juzgadas.length === torres.length) return OK(['piso_venta.torres[].alineada/estable'], `Las ${torres.length} torres en cuadro se ven alineadas y estables.`);
    return CIEGO('No se alcanza a juzgar la alineación de todas las torres.');
  },

  separacion_medida_marca: (ev) => {
    const torres = ev.piso_venta?.torres;
    if (!torres || torres.length === 0) return CIEGO('No se ven torres de llantas.');
    const mezcladas = torres.filter((t) => t.marcas_mezcladas === true);
    if (mezcladas.length > 0) {
      return FALLA(['piso_venta.torres[].marcas_mezcladas'], `${mezcladas.length} torre(s) mezclan marcas.`);
    }
    const sinMedida = torres.filter((t) => t.medida_unica === false);
    if (sinMedida.length > 0) return FALLA(['piso_venta.torres[].medida_unica=false'], `${sinMedida.length} torre(s) mezclan medidas.`);
    const limpias = torres.filter((t) => t.medida_unica === true && t.marcas_mezcladas === false);
    if (limpias.length === torres.length) return OK(['piso_venta.torres[].medida_unica'], 'Cada torre en cuadro va con una medida y una marca.');
    return CIEGO('No se alcanza a juzgar la separación por medida y marca.');
  },

  tres_marcas_piso: (ev) => {
    const marcas = ev.piso_venta?.marcas;
    if (!marcas || marcas.length === 0) return CIEGO('No se distinguen marcas en el piso.');
    const faltan = ['michelin', 'bfgoodrich', 'uniroyal'].filter((m) => !incluyeMarca(marcas, m));
    if (faltan.length === 0) return OK(['piso_venta.marcas'], `Se ven las tres marcas: ${marcas.join(', ')}.`);
    return FALLA(['piso_venta.marcas'], `No se ve ${faltan.join(', ')} en el piso.`);
  },

  linea_premium_visible: (ev) => {
    const p = ev.piso_venta?.premium;
    if (!p) return CIEGO('No se distingue la línea premium.');
    if (b(p.en_altura) === false) return FALLA(['piso_venta.premium.en_altura=false'], 'La línea premium no está en altura.');
    if (b(p.frontal) === false) return FALLA(['piso_venta.premium.frontal=false'], 'La línea premium no está al frente del cliente.');
    if (b(p.en_altura) === true && b(p.frontal) === true) return OK(['piso_venta.premium'], 'La línea premium se ve en altura y al frente.');
    return CIEGO('No se alcanza a juzgar la línea premium.');
  },

  profundidad_surtido: (ev, ctx) => {
    const n = ev.piso_venta?.medidas_distintas;
    if (n === null || n === undefined) return CIEGO('No se puede contar cuántas medidas distintas hay.');
    const umbral = ctx.umbralMedidas ?? 3;
    if (n >= umbral) return OK(['piso_venta.medidas_distintas'], `Se cuentan ${n} medidas distintas en piso.`);
    return FALLA(['piso_venta.medidas_distintas'], `Solo se cuentan ${n} medidas distintas en piso.`);
  },

  sin_llantas_fuera_lugar: (ev) => {
    const l = ev.piso_venta?.llantas_fuera;
    if (!l) return CIEGO('No se alcanza a juzgar si hay llantas fuera de lugar.');
    if (l.hay === true) {
      return FALLA(['piso_venta.llantas_fuera.hay=true'], `Hay llantas fuera de lugar${l.donde.length ? ` en ${l.donde.join(', ')}` : ''}.`);
    }
    if (l.hay === false) return OK(['piso_venta.llantas_fuera.hay=false'], 'No se ven llantas fuera de lugar.');
    return CIEGO('No se alcanza a juzgar si hay llantas fuera de lugar.');
  },

  exhibicion_camion: (ev) => {
    const c = ev.piso_venta?.camion;
    if (!c) return CIEGO('No se distingue exhibición de camión o agrícola.');
    if (c.presente === true) return OK(['piso_venta.camion.presente'], 'Hay exhibición de camión o agrícola.');
    return CIEGO('No se ve exhibición de camión; solo aplica en sucursales con esa línea.');
  },

  rines_accesorios: (ev) => {
    const r = ev.piso_venta?.rines;
    if (!r) return CIEGO('No se ven rines ni accesorios.');
    if (r.presentes === false) {
      if (!r.verificado_en) return CIEGO('No se alcanza a ver si hay rines exhibidos.');
      return FALLA(['piso_venta.rines.presentes=false'], `No hay rines ni accesorios donde se revisó (${r.verificado_en}).`);
    }
    if (b(r.con_precio) === false) return FALLA(['piso_venta.rines.con_precio=false'], 'Los rines exhibidos no tienen precio.');
    if (b(r.con_precio) === true) return OK(['piso_venta.rines'], 'Rines y accesorios exhibidos con precio.');
    return CIEGO('No se alcanza a juzgar el precio de los rines.');
  },

  corte_tecnico: (ev) => {
    const c = ev.piso_venta?.corte_tecnico;
    if (!c) return CIEGO('No se ve corte o muestra técnica de llanta.');
    if (c.presente === true) return OK(['piso_venta.corte_tecnico.presente'], 'Hay corte o muestra técnica de llanta.');
    if (!c.verificado_en) return CIEGO('No se alcanza a ver si hay corte técnico.');
    return FALLA(['piso_venta.corte_tecnico.presente=false'], `No hay corte o muestra técnica donde se revisó (${c.verificado_en}).`);
  },

  precio_visible_torre: (ev) => {
    const torres = ev.piso_venta?.torres;
    if (!torres || torres.length === 0) return CIEGO('No se ven torres para revisar precio.');
    const sinPrecio = torres.filter((t) => t.precio_legible === false);
    if (sinPrecio.length > 0) {
      return FALLA(['piso_venta.torres[].precio_legible'], `${sinPrecio.length} de ${torres.length} torre(s) sin precio legible.`);
    }
    const conPrecio = torres.filter((t) => t.precio_legible === true);
    if (conPrecio.length === torres.length) return OK(['piso_venta.torres[].precio_legible'], `Las ${torres.length} torres en cuadro tienen precio legible.`);
    return CIEGO('No se alcanza a juzgar el precio de todas las torres.');
  },

  etiqueta_coincide: (ev) => {
    const torres = ev.piso_venta?.torres;
    if (!torres || torres.length === 0) return CIEGO('No se ven etiquetas de llanta.');
    const legibles = torres.filter((t) => t.etiqueta_legible === true);
    if (legibles.length === 0) return CIEGO('Ninguna etiqueta se alcanza a leer.');
    const noCoinciden = legibles.filter(
      (t) => t.etiqueta_medida && t.medida && !normalizarMedida(t.etiqueta_medida).startsWith(normalizarMedida(t.medida).replace(/\+$/, '')),
    );
    if (noCoinciden.length > 0) {
      const t = noCoinciden[0];
      return FALLA(['piso_venta.torres[].etiqueta_medida'], `La etiqueta dice ${t.etiqueta_medida} y la llanta es ${t.medida}.`);
    }
    const comparables = legibles.filter((t) => t.etiqueta_medida && t.medida);
    if (comparables.length === legibles.length) return OK(['piso_venta.torres[].etiqueta_medida'], 'La medida de la etiqueta coincide con la llanta.');
    return CIEGO('No se alcanza a comparar etiqueta y llanta.');
  },

  etiquetas_vigentes: (ev) => {
    const p = ev.piso_venta?.precios;
    if (!p) return CIEGO('No se alcanza a juzgar si las etiquetas están vigentes.');
    if (p.tachados === true) return FALLA(['piso_venta.precios.tachados=true'], 'Hay precios tachados o corregidos a mano.');
    if (p.corregidos_a_mano === true) return FALLA(['piso_venta.precios.corregidos_a_mano=true'], 'Hay precios corregidos a mano.');
    if (p.tachados === false && p.corregidos_a_mano === false) return OK(['piso_venta.precios'], 'Las etiquetas se ven vigentes, sin tachaduras.');
    return CIEGO('No se alcanza a juzgar la vigencia de las etiquetas.');
  },

  pop_campana_mes: (ev) => {
    const pop = ev.piso_venta?.pop;
    if (pop === undefined) return CIEGO('No se alcanza a juzgar el POP de campaña.');
    if (pop.length === 0) {
      if (!ev.piso_venta?.pop_verificado_en) return CIEGO('No se alcanza a ver si hay POP de campaña.');
      return FALLA(['piso_venta.pop=[]'], `No hay POP de la campaña donde se revisó (${ev.piso_venta.pop_verificado_en}).`);
    }
    return OK(['piso_venta.pop'], `Hay ${pop.length} pieza(s) de POP en piso.`);
  },

  pop_bien_instalado: (ev) => {
    const pop = ev.piso_venta?.pop;
    if (pop === undefined) return CIEGO('No se alcanza a juzgar la instalación del POP.');
    if (pop.length === 0) return CIEGO('No hay POP que juzgar.');
    const malos = pop.filter((p) => p.estado !== 'plano');
    if (malos.length > 0) {
      return FALLA(['piso_venta.pop[].estado'], `${malos.length} pieza(s) de POP con ${malos.map((p) => p.estado).join(', ')}.`);
    }
    return OK(['piso_venta.pop[].estado'], 'El POP está plano y completo.');
  },

  sin_material_anterior: (ev) => {
    const pop = ev.piso_venta?.pop;
    if (pop === undefined) return CIEGO('No se alcanza a juzgar si hay material anterior.');
    const anteriores = pop.filter((p) => p.campana === 'anterior');
    if (anteriores.length > 0) {
      return FALLA(['piso_venta.pop[].campana=anterior'], `${anteriores.length} pieza(s) de campañas anteriores${anteriores[0].texto ? `: «${anteriores[0].texto}»` : ''}.`);
    }
    if (pop.some((p) => p.campana === 'no_se_sabe')) return CIEGO('No se puede saber de qué campaña es el material.');
    return OK(['piso_venta.pop[].campana'], 'El material visible es de la campaña vigente.');
  },

  senaletica_garantia: (ev) => {
    const g = ev.piso_venta?.garantia;
    if (!g) return CIEGO('No se distingue la señalética de garantía.');
    if (g.presente === false) {
      if (!ausenciaVerificada(g)) return CIEGO('No se alcanza a ver si hay señalética de garantía.');
      return FALLA(['piso_venta.garantia.presente=false'], `No hay señalética de garantía donde se revisó (${g.verificado_en}).`);
    }
    return OK(['piso_venta.garantia'], 'La señalética de garantía está a la vista.');
  },

  material_red_camion: (ev) => {
    const r = ev.piso_venta?.red_camion;
    if (!r) return CIEGO('No se distingue material de Red de Servicio Camión.');
    if (r.presente === true) return OK(['piso_venta.red_camion.presente'], 'Hay material de Red de Servicio Camión.');
    return CIEGO('No se ve material de Red Camión; solo aplica en sucursales con esa línea.');
  },

  piso_barrido: (ev) => {
    const p = ev.piso_venta?.piso;
    if (!p) return CIEGO('No se alcanza a juzgar el piso de venta.');
    if (p.manchas.length > 0) return FALLA(['piso_venta.piso.manchas'], `El piso tiene ${p.manchas.join(', ')}.`);
    if (b(p.barrido) === false) return FALLA(['piso_venta.piso.barrido=false'], 'El piso se ve sucio.');
    if (b(p.barrido) === true) return OK(['piso_venta.piso.barrido'], 'El piso se ve barrido y sin manchas.');
    return CIEGO('No se alcanza a juzgar el piso.');
  },

  manejo_residuos: (ev) => {
    const r = ev.piso_venta?.residuos;
    if (!r) return CIEGO('No se alcanza a juzgar el manejo de residuos.');
    if (r.sueltos.length > 0) return FALLA(['piso_venta.residuos.sueltos'], `Hay residuos fuera del contenedor: ${r.sueltos.join(', ')}.`);
    if (b(r.en_contenedor) === true) return OK(['piso_venta.residuos.en_contenedor'], 'Los residuos están en el contenedor.');
    if (b(r.en_contenedor) === false) return FALLA(['piso_venta.residuos.en_contenedor=false'], 'Los residuos no están en el contenedor.');
    return CIEGO('No se alcanza a juzgar el manejo de residuos.');
  },

  // ─── Mostrador, caja y área de espera ───
  mostrador_ordenado: (ev) => {
    const m = ev.mostrador;
    if (!m) return CIEGO('No se ve el mostrador.');
    if (b(m.papeleria) === true) return FALLA(['mostrador.papeleria=true'], 'Hay papelería acumulada en el mostrador.');
    if (b(m.objetos_personales) === true) return FALLA(['mostrador.objetos_personales=true'], 'Hay objetos personales en el mostrador.');
    if (b(m.ordenado) === false) return FALLA(['mostrador.ordenado=false'], 'El mostrador se ve desordenado.');
    if (b(m.ordenado) === true) return OK(['mostrador.ordenado'], 'El mostrador se ve ordenado.');
    return CIEGO('No se alcanza a juzgar el mostrador.');
  },

  precio_servicios: (ev) => {
    const p = ev.mostrador?.precio_servicios;
    if (!p) return CIEGO('No se distingue el precio de servicios.');
    if (p.presente === false) {
      if (!ausenciaVerificada(p)) return CIEGO('No se alcanza a ver si está el precio de servicios.');
      return FALLA(['mostrador.precio_servicios.presente=false'], `No hay precio de servicios donde se revisó (${p.verificado_en}).`);
    }
    if (b(p.legible) === false) return FALLA(['mostrador.precio_servicios.legible=false'], 'El precio de servicios no se lee.');
    if (b(p.legible) === true) return OK(['mostrador.precio_servicios'], 'El precio de servicios está a la vista y legible.');
    return CIEGO('No se alcanza a juzgar el precio de servicios.');
  },

  condiciones_promocion: (ev) => {
    const c = ev.mostrador?.condiciones_promo;
    if (!c) return CIEGO('No se distinguen las condiciones de la promoción.');
    if (c.presente === false) {
      if (!ausenciaVerificada(c)) return CIEGO('No se alcanza a ver si están las condiciones de la promoción.');
      return FALLA(['mostrador.condiciones_promo.presente=false'], `No hay condiciones de la promoción donde se revisó (${c.verificado_en}).`);
    }
    if (b(c.vigencia_legible) === false) return FALLA(['mostrador.condiciones_promo.vigencia_legible=false'], 'No se lee la vigencia de la promoción.');
    if (b(c.vigencia_legible) === true) return OK(['mostrador.condiciones_promo'], 'Las condiciones y la vigencia se leen.');
    return CIEGO('No se alcanza a juzgar las condiciones de la promoción.');
  },

  politicas_garantia_visibles: (ev) => {
    const p = ev.mostrador?.politicas;
    if (!p) return CIEGO('No se distinguen las políticas y la garantía.');
    if (p.presente === false) {
      if (!ausenciaVerificada(p)) return CIEGO('No se alcanza a ver si están las políticas de garantía.');
      return FALLA(['mostrador.politicas.presente=false'], `No hay políticas ni garantía donde se revisó (${p.verificado_en}).`);
    }
    return OK(['mostrador.politicas'], 'Las políticas y la garantía están a la vista.');
  },

  area_espera_habilitada: (ev) => {
    const a = ev.mostrador?.area_espera;
    if (!a) return CIEGO('No se ve el área de espera.');
    if (b(a.habilitada) === true) return OK(['mostrador.area_espera.habilitada'], 'El área de espera está habilitada.');
    if (b(a.habilitada) === false) return FALLA(['mostrador.area_espera.habilitada=false'], 'El área de espera no está habilitada.');
    return CIEGO('No se alcanza a juzgar el área de espera.');
  },

  area_espera_limpia: (ev) => {
    const a = ev.mostrador?.area_espera;
    if (!a) return CIEGO('No se ve el área de espera.');
    if (b(a.limpia) === true) return OK(['mostrador.area_espera.limpia'], 'El área de espera se ve limpia.');
    if (b(a.limpia) === false) return FALLA(['mostrador.area_espera.limpia=false'], 'El área de espera se ve sucia.');
    return CIEGO('No se alcanza a juzgar la limpieza del área de espera.');
  },

  // ─── Taller ───
  area_trabajo_sin_herramienta: (ev) => {
    const h = ev.taller?.herramientas;
    if (!h) return CIEGO('No se alcanza a juzgar si hay herramienta tirada.');
    if (b(h.en_su_lugar) === false) return FALLA(['taller.herramientas.en_su_lugar=false'], 'Hay herramienta tirada en el área de trabajo.');
    if (b(h.en_su_lugar) === true) return OK(['taller.herramientas.en_su_lugar'], 'La herramienta está en su lugar.');
    return CIEGO('No se alcanza a juzgar el área de trabajo.');
  },

  bahias_despejadas: (ev) => {
    const b2 = ev.taller?.bahias;
    if (!b2) return CIEGO('No se ven las bahías.');
    if (b2.obstaculos.length > 0) return FALLA(['taller.bahias.obstaculos'], `Hay ${b2.obstaculos.join(', ')} en las bahías.`);
    if (b(b2.despejadas) === true) return OK(['taller.bahias.despejadas'], 'Las bahías están ordenadas y despejadas.');
    if (b(b2.despejadas) === false) return FALLA(['taller.bahias.despejadas=false'], 'Las bahías están ocupadas con material acumulado.');
    return CIEGO('No se alcanza a juzgar las bahías.');
  },

  equipo_alineacion_balanceo: (ev) => {
    const e = ev.taller?.equipo_alineacion;
    if (!e) return CIEGO('No se distingue el equipo de alineación y balanceo.');
    if (e.presente === false) {
      if (!ausenciaVerificada(e)) return CIEGO('No se alcanza a ver si está el equipo de alineación.');
      return FALLA(['taller.equipo_alineacion.presente=false'], `No hay equipo de alineación donde se revisó (${e.verificado_en}).`);
    }
    if (b(e.usable) === false) return FALLA(['taller.equipo_alineacion.usable=false'], 'El equipo de alineación no se ve en condición de uso.');
    if (b(e.usable) === true) return OK(['taller.equipo_alineacion'], 'El equipo de alineación y balanceo está presente y usable.');
    return CIEGO('No se alcanza a juzgar el equipo de alineación.');
  },

  extintor_vigente: (ev) => {
    const e = ev.taller?.extintor;
    if (!e) return CIEGO('No se distingue el extintor.');
    if (e.presente === false) {
      if (!ausenciaVerificada(e)) return CIEGO('No se alcanza a ver si está el extintor.');
      return FALLA(['taller.extintor.presente=false'], `No hay extintor donde se revisó (${e.verificado_en}).`);
    }
    if (b(e.senalizado) === false) return FALLA(['taller.extintor.senalizado=false'], 'El extintor no está señalizado.');
    if (b(e.fecha_legible) === false) return CIEGO('El extintor está, pero la fecha no se alcanza a leer.');
    if (b(e.fecha_legible) === true) return OK(['taller.extintor'], 'El extintor está señalizado y con fecha legible.');
    return CIEGO('No se alcanza a juzgar la vigencia del extintor.');
  },

  torquimetro_visible: (ev) => {
    const t = ev.taller?.torquimetro;
    if (!t) return CIEGO('No se distingue el torquímetro.');
    if (t.presente === true) return OK(['taller.torquimetro.presente'], 'El torquímetro está a la vista.');
    return CIEGO('No se distingue un torquímetro de otras llaves del tablero.');
  },

  rutas_salidas_libres: (ev) => {
    const r = ev.taller?.rutas;
    if (!r) return CIEGO('No se alcanzan a juzgar las rutas de paso.');
    if (b(r.libres) === true) return OK(['taller.rutas.libres'], 'Las rutas de paso y salidas están libres.');
    if (b(r.libres) === false) return FALLA(['taller.rutas.libres=false'], 'Hay material bloqueando rutas o salidas.');
    return CIEGO('No se alcanza a juzgar las rutas de paso.');
  },

  llantas_desecho_area: (ev) => {
    const l = ev.taller?.llantas_desecho;
    if (!l) return CIEGO('No se alcanza a juzgar las llantas de desecho.');
    if (b(l.apartadas) === true) return OK(['taller.llantas_desecho.apartadas'], 'Las llantas de desecho están en su área.');
    if (b(l.apartadas) === false) return FALLA(['taller.llantas_desecho.apartadas=false'], 'Hay llantas de desecho fuera de su área.');
    return CIEGO('No se alcanza a juzgar las llantas de desecho.');
  },

  pintura_piso_taller: (ev) => {
    const p = ev.taller?.piso;
    if (!p) return CIEGO('No se alcanza a juzgar la pintura del piso.');
    if (b(p.pintura_ok) === true) return OK(['taller.piso.pintura_ok'], 'La pintura del piso del taller está en buen estado.');
    if (b(p.pintura_ok) === false) return FALLA(['taller.piso.pintura_ok=false'], 'La pintura del piso está descascarada o levantada.');
    return CIEGO('No se alcanza a juzgar la pintura del piso.');
  },

  lineas_piso: (ev) => {
    const p = ev.taller?.piso;
    if (!p) return CIEGO('No se alcanzan a juzgar las líneas de piso.');
    if (b(p.lineas_ok) === true) return OK(['taller.piso.lineas_ok'], 'Las líneas de piso están completas.');
    if (b(p.lineas_ok) === false) return FALLA(['taller.piso.lineas_ok=false'], 'Faltan líneas de piso o están borradas.');
    return CIEGO('No se alcanza a juzgar las líneas de piso.');
  },

  piso_sin_hoyos: (ev) => {
    const p = ev.taller?.piso;
    if (!p) return CIEGO('No se alcanza a juzgar el estado del piso.');
    if (b(p.hoyos) === true) return FALLA(['taller.piso.hoyos=true'], 'El piso tiene hoyos o desniveles.');
    if (b(p.hoyos) === false) return OK(['taller.piso.hoyos=false'], 'El piso se ve sin hoyos ni desniveles.');
    return CIEGO('No se alcanza a juzgar el estado del piso.');
  },

  // ─── Bodega ───
  inventario_apilado: (ev) => {
    const torres = ev.bodega?.torres;
    if (!torres || torres.length === 0) return CIEGO('No se ven torres en la bodega.');
    const malas = torres.filter((t) => t.estable === false || t.alineada === false || !t.medida);
    if (malas.length > 0) return FALLA(['bodega.torres'], `${malas.length} de ${torres.length} torre(s) mal apiladas o sin medida.`);
    const bien = torres.filter((t) => t.estable === true && t.alineada === true && !!t.medida);
    if (bien.length === torres.length) return OK(['bodega.torres'], 'El inventario se ve apilado por medida y estable.');
    return CIEGO('No se alcanza a juzgar el apilado del inventario.');
  },

  pasillos_transitables: (ev) => {
    const p = ev.bodega?.pasillos;
    if (!p) return CIEGO('No se alcanzan a juzgar los pasillos de la bodega.');
    if (b(p.libres) === true) return OK(['bodega.pasillos.libres'], 'Los pasillos están transitables.');
    if (b(p.libres) === false) return FALLA(['bodega.pasillos.libres=false'], 'Los pasillos están bloqueados.');
    return CIEGO('No se alcanza a juzgar los pasillos.');
  },

  producto_danado_separado: (ev) => {
    const d = ev.bodega?.danado;
    if (!d) return CIEGO('No se alcanza a juzgar el producto dañado.');
    if (b(d.separado) === true) return OK(['bodega.danado.separado'], 'El producto dañado está separado.');
    if (b(d.separado) === false) return FALLA(['bodega.danado.separado=false'], 'El producto dañado está revuelto con el bueno.');
    return CIEGO('No se alcanza a juzgar el producto dañado.');
  },

  // ─── Baños ───
  banos_condiciones: (ev) => {
    const b2 = ev.banos;
    if (!b2) return CIEGO('No hay foto del baño.');
    if (b(b2.limpios) === false) return FALLA(['banos.limpios=false'], 'El baño se ve sucio.');
    if (b(b2.insumos) === false) return FALLA(['banos.insumos=false'], 'El baño no tiene insumos.');
    if (b(b2.limpios) === true && b(b2.insumos) === true) return OK(['banos'], 'El baño está limpio y con insumos.');
    return CIEGO('No se alcanza a juzgar el baño.');
  },

  // ─── Personal ───
  uniforme_completo: (ev) => {
    const personas = personasCerca(ev.personas);
    if (personas.length === 0) return CIEGO('No hay personal de cerca en cuadro.');
    const malos = personas.filter((p) => p.uniforme_marca === false || p.uniforme_limpio === false);
    if (malos.length > 0) return FALLA(['personas[].uniforme'], `${malos.length} persona(s) sin uniforme completo o limpio.`);
    const bien = personas.filter((p) => p.uniforme_marca === true && p.uniforme_limpio === true);
    if (bien.length === personas.length) return OK(['personas[].uniforme'], 'El personal en cuadro trae uniforme completo y limpio.');
    return CIEGO('No se alcanza a juzgar el uniforme.');
  },

  personal_area_atencion: (ev) => {
    const personas = ev.personas;
    const zonaAtencion = ev.zonas.includes('mostrador_caja') || ev.zonas.includes('piso_venta');
    if (personas === undefined) return CIEGO('No se alcanza a juzgar si hay personal atendiendo.');
    if (personas.length > 0) return OK(['personas'], 'Hay personal en el área de atención.');
    if (zonaAtencion) return FALLA(['personas=[]'], 'El área de atención está en cuadro y no hay nadie.');
    return CIEGO('No hay área de atención en cuadro.');
  },

  identificacion_nombre: (ev) => {
    const personas = personasCerca(ev.personas);
    if (personas.length === 0) return CIEGO('No hay personal de cerca en cuadro.');
    if (personas.some((p) => p.gafete_legible === true)) return OK(['personas[].gafete_legible'], 'Se alcanza a leer la identificación con nombre.');
    if (personas.every((p) => p.gafete_legible === false)) {
      return FALLA(['personas[].gafete_legible=false'], 'El personal no trae identificación con nombre legible.');
    }
    return CIEGO('No se alcanza a leer la identificación.');
  },

  atencion_cliente_curso: (ev) => {
    const personas = personasCerca(ev.personas);
    if (personas.length === 0) return CIEGO('No hay personal de cerca en cuadro.');
    if (personas.some((p) => p.atendiendo_cliente === true)) return OK(['personas[].atendiendo_cliente'], 'Hay asesor atendiendo a un cliente.');
    if (personas.every((p) => p.atendiendo_cliente === false)) return FALLA(['personas[].atendiendo_cliente=false'], 'El personal en cuadro no está atendiendo a un cliente.');
    return CIEGO('No se alcanza a juzgar la atención.');
  },

  equipo_proteccion: (ev) => {
    const personas = personasCerca(ev.personas);
    if (personas.length === 0) return CIEGO('No hay personal de cerca en cuadro.');
    if (personas.some((p) => p.epp.length > 0)) return OK(['personas[].epp'], 'El personal en cuadro trae equipo de protección.');
    if (personas.every((p) => p.epp.length === 0)) return FALLA(['personas[].epp=[]'], 'El personal en cuadro no trae equipo de protección.');
    return CIEGO('No se alcanza a juzgar el equipo de protección.');
  },

  // ─── Unidad de servicio ───
  rotulacion_unidad: (ev) => {
    const u = ev.unidad_servicio;
    if (!u || u.presente === false) return CIEGO('No hay unidad de servicio en cuadro.');
    if (b(u.rotulada) === false) return FALLA(['unidad_servicio.rotulada=false'], 'La unidad no está rotulada con la marca.');
    if (b(u.estado_ok) === false) return FALLA(['unidad_servicio.estado_ok=false'], 'La unidad se ve en mal estado.');
    if (b(u.rotulada) === true && b(u.estado_ok) === true) return OK(['unidad_servicio'], 'La unidad está rotulada y en buen estado.');
    return CIEGO('No se alcanza a juzgar la unidad de servicio.');
  },

  // ─── Transversal ───
  iluminacion_suficiente: (ev) => {
    if (ev.iluminacion === 'suficiente') return OK(['iluminacion'], 'La foto tiene luz suficiente para juzgar color, manchas y letras.');
    if (ev.iluminacion === 'insuficiente') return FALLA(['iluminacion=insuficiente'], 'La foto está oscura: no se alcanza a juzgar color, manchas ni letras.');
    return CIEGO('No se alcanza a juzgar la iluminación.');
  },

  sucursal_identificable: (ev) => {
    if (!ev.rotulo_sucursal) return CIEGO('No se lee ningún rótulo de sucursal en la foto.');
    if (normalizar(ev.rotulo_sucursal).includes('multi llantas')) {
      return OK(['rotulo_sucursal'], `El rótulo identifica la sucursal: «${ev.rotulo_sucursal}».`);
    }
    return FALLA(['rotulo_sucursal'], `El rótulo visible no identifica a Multi Llantas: «${ev.rotulo_sucursal}».`);
  },

  tipo_foto_reconocible: (ev, ctx) => {
    const tipo = ctx.tipoFotoDeclarado;
    if (!tipo) return CIEGO('La foto no trae tipo declarado.');
    if (ev.zonas.length === 0) return CIEGO('No se reconoce la zona de la foto.');
    return OK(['zonas'], `La foto corresponde a ${ev.zonas.map((z) => NOMBRE_ZONA[z]).join(', ')}.`);
  },

  muros_columnas: (ev) => {
    const m = ev.muros;
    if (!m) return CIEGO('No se alcanzan a ver muros ni columnas.');
    if (m.danos.length > 0) return FALLA(['muros.danos'], `Los muros muestran ${m.danos.join(', ')}.`);
    if (b(m.pintados) === false) return FALLA(['muros.pintados=false'], 'Los muros o columnas no están pintados.');
    if (b(m.pintados) === true) return OK(['muros.pintados'], 'Muros y columnas se ven pintados.');
    return CIEGO('No se alcanza a juzgar muros y columnas.');
  },
};

/** Zonas cuyo grupo depende de que la zona esté en cuadro. */
/**
 * Una ausencia solo cuenta como falla si el modelo dice dónde la verificó.
 * «No hay extintor» sin decir en qué pared no es evidencia: es una suposición.
 */
function ausenciaVerificada(obj: { presente?: boolean; verificado_en?: string | null } | undefined): boolean {
  return obj?.presente === false && typeof obj.verificado_en === 'string' && obj.verificado_en.length > 0;
}

/** La zona se ve completa: solo entonces se puede decir que algo falta. */
function vistaCompleta(ev: EvidenciaFoto, zona: 'fachada' | 'piso_venta' | 'mostrador' | 'taller' | 'bodega'): boolean {
  return ev[zona]?.vista === 'completa';
}

/** Personas de las que se distingue ropa y gafete: solo esas se juzgan. */
function personasCerca(personas: EvidenciaFoto['personas']) {
  return (personas ?? []).filter((p) => p.distancia === 'cerca');
}

const ZONAS_FISICAS = new Set<GrupoCriterio>([
  'fachada',
  'piso_venta',
  'mostrador_caja',
  'taller',
  'bodega',
  'banos',
]);

export function tieneRegla(criterioId: string): boolean {
  return criterioId in REGLAS || CRITERIO_A_GRUPO[criterioId] === 'no_foto';
}

/**
 * Evalúa un criterio contra la evidencia. El despacho aplica la regla de zona
 * antes de la regla propia: si la zona del criterio no está en cuadro, el
 * veredicto es `no_se_ve` y la regla ni se ejecuta.
 */
export function evaluarCriterio(criterioId: string, ev: EvidenciaFoto, ctx: ContextoFoto = {}): Veredicto {
  const grupo = CRITERIO_A_GRUPO[criterioId];
  if (!grupo) {
    return { criterioId, grupo: 'no_foto', estado: 'no_se_ve', evidencia: [], motivo: 'Criterio sin zona asignada.' };
  }

  if (grupo === 'no_foto') {
    return {
      criterioId,
      grupo,
      estado: 'no_se_ve',
      evidencia: [],
      motivo: MOTIVO_NO_FOTO[criterioId] ?? 'No se resuelve con una foto.',
    };
  }

  if (ZONAS_FISICAS.has(grupo) && !ev.zonas.includes(grupo as never)) {
    return {
      criterioId,
      grupo,
      estado: 'no_se_ve',
      evidencia: [],
      motivo: `${NOMBRE_ZONA[grupo]} no está en cuadro.`,
    };
  }

  if (grupo === 'personal' && (!ev.personas || ev.personas.length === 0) && !ev.zonas.includes('personal')) {
    return { criterioId, grupo, estado: 'no_se_ve', evidencia: [], motivo: 'No hay personal en cuadro.' };
  }

  const regla = REGLAS[criterioId];
  if (!regla) {
    return { criterioId, grupo, estado: 'no_se_ve', evidencia: [], motivo: 'Sin regla para este criterio.' };
  }

  const resultado = regla(ev, ctx);
  return { criterioId, grupo, ...resultado };
}

/** Evalúa todos los criterios del catálogo contra la evidencia de una foto. */
export function evaluarFoto(
  criterios: string[],
  ev: EvidenciaFoto,
  ctx: ContextoFoto = {},
): Veredicto[] {
  return criterios.map((id) => evaluarCriterio(id, ev, ctx));
}

export const CRITERIOS_CON_REGLA = Object.keys(REGLAS);
