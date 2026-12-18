/**
 * Motor por evidencia — catálogo reagrupado por zona
 *
 * El catálogo de Multi Llantas no está agrupado por zonas del local: «precios y
 * etiquetado» y «material de marca» viven dentro del piso de venta, y «pintura»
 * vive dentro del taller. Por eso elegir un área no equivale a elegir una zona,
 * y por eso la clasificación automática de área nunca alcanzó al selector
 * (ver scripts/calibracion/LEEME.md).
 *
 * Aquí cada uno de los 64 criterios se asigna a UNA zona física, sin solaparse:
 * la zona se decide por dónde está el objeto que el criterio juzga, no por el
 * tema del criterio. Tres grupos quedan fuera de esa partición:
 *
 * - `transversal`: se juzga en cualquier foto, sin importar la zona (iluminación,
 *   sucursal identificable, muros y columnas, tipo de foto declarado).
 * - `no_foto`: no se resuelve con una foto (sistema, visita, set completo).
 *   Siempre sale `no_se_ve` con el motivo escrito, nunca una falla.
 * - `personal` y `unidad_servicio` son zonas que dependen de que haya una
 *   persona o un vehículo en cuadro, no de dónde esté la cámara.
 */

import type { ZonaId } from './esquema';

export type GrupoCriterio = ZonaId | 'transversal' | 'no_foto';

export const NOMBRE_ZONA: Record<ZonaId | 'transversal' | 'no_foto', string> = {
  fachada: 'Fachada y exterior',
  piso_venta: 'Piso de venta',
  mostrador_caja: 'Mostrador, caja y área de espera',
  taller: 'Taller y bahías',
  bodega: 'Bodega y almacén',
  banos: 'Baños',
  personal: 'Personal en cuadro',
  unidad_servicio: 'Unidad de servicio',
  transversal: 'Transversal (se juzga en cualquier foto)',
  no_foto: 'No se resuelve con foto',
};

/** Criterio → zona. Cada criterio aparece exactamente una vez. */
export const CRITERIO_A_GRUPO: Record<string, GrupoCriterio> = {
  rotulo_principal: 'fachada',
  fachada_limpia: 'fachada',
  manta_campana_vigente: 'fachada',
  accesos_despejados: 'fachada',
  identidad_programa: 'fachada',
  horario_telefono: 'fachada',
  banderolas: 'fachada',
  manta_promociones_correcta: 'fachada',
  rejas_portones: 'fachada',

  torres_alineadas: 'piso_venta',
  separacion_medida_marca: 'piso_venta',
  tres_marcas_piso: 'piso_venta',
  linea_premium_visible: 'piso_venta',
  profundidad_surtido: 'piso_venta',
  sin_llantas_fuera_lugar: 'piso_venta',
  exhibicion_camion: 'piso_venta',
  rines_accesorios: 'piso_venta',
  corte_tecnico: 'piso_venta',
  precio_visible_torre: 'piso_venta',
  etiqueta_coincide: 'piso_venta',
  etiquetas_vigentes: 'piso_venta',
  pop_campana_mes: 'piso_venta',
  pop_bien_instalado: 'piso_venta',
  sin_material_anterior: 'piso_venta',
  senaletica_garantia: 'piso_venta',
  material_red_camion: 'piso_venta',
  piso_barrido: 'piso_venta',
  manejo_residuos: 'piso_venta',

  mostrador_ordenado: 'mostrador_caja',
  precio_servicios: 'mostrador_caja',
  condiciones_promocion: 'mostrador_caja',
  politicas_garantia_visibles: 'mostrador_caja',
  area_espera_habilitada: 'mostrador_caja',
  area_espera_limpia: 'mostrador_caja',

  area_trabajo_sin_herramienta: 'taller',
  bahias_despejadas: 'taller',
  equipo_alineacion_balanceo: 'taller',
  extintor_vigente: 'taller',
  torquimetro_visible: 'taller',
  rutas_salidas_libres: 'taller',
  llantas_desecho_area: 'taller',
  pintura_piso_taller: 'taller',
  lineas_piso: 'taller',
  piso_sin_hoyos: 'taller',

  inventario_apilado: 'bodega',
  pasillos_transitables: 'bodega',
  producto_danado_separado: 'bodega',

  banos_condiciones: 'banos',

  uniforme_completo: 'personal',
  personal_area_atencion: 'personal',
  identificacion_nombre: 'personal',
  atencion_cliente_curso: 'personal',
  equipo_proteccion: 'personal',

  rotulacion_unidad: 'unidad_servicio',

  iluminacion_suficiente: 'transversal',
  sucursal_identificable: 'transversal',
  tipo_foto_reconocible: 'transversal',
  muros_columnas: 'transversal',

  precio_piso_vs_sistema: 'no_foto',
  certificacion_personal: 'no_foto',
  inventario_fisico_vs_sistema: 'no_foto',
  evidencia_entrega_vehiculo: 'no_foto',
  fecha_hora_visita: 'no_foto',
  cobertura_set_completa: 'no_foto',
};

/** Motivo que se reporta en los criterios que no se resuelven con una foto. */
export const MOTIVO_NO_FOTO: Record<string, string> = {
  precio_piso_vs_sistema: 'Pide el precio del sistema, no se resuelve con la foto.',
  certificacion_personal: 'Pide el registro de certificación del personal.',
  inventario_fisico_vs_sistema: 'Pide el conteo del sistema.',
  evidencia_entrega_vehiculo: 'Pide el checklist firmado de la visita.',
  fecha_hora_visita: 'Pide el metadato de la captura.',
  cobertura_set_completa: 'Pide el set completo de fotos de la visita.',
};

/** Zonas que el selector de tipo de foto puede declarar, si se usa. */
export const ZONAS_POR_TIPO_FOTO: Record<string, ZonaId[]> = {
  facade: ['fachada'],
  retail_shelf: ['piso_venta'],
  promotional: ['piso_venta', 'fachada'],
  condition: ['piso_venta', 'taller', 'mostrador_caja', 'bodega'],
  equipment: ['taller'],
  general: [],
};

export function criteriosDeGrupo(criterios: string[], grupo: GrupoCriterio): string[] {
  return criterios.filter((id) => CRITERIO_A_GRUPO[id] === grupo);
}

export function grupoDeCriterio(id: string): GrupoCriterio {
  const grupo = CRITERIO_A_GRUPO[id];
  if (!grupo) throw new Error(`Criterio sin zona asignada: ${id}`);
  return grupo;
}
