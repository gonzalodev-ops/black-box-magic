/**
 * MVP — Prueba de evaluacion de fotos para Multi Llantas
 *
 * Configuracion fija del motor v3 para la prueba con el cliente: una visita de
 * hasta cinco fotos se juzga contra el catalogo de 31 criterios y se devuelve
 * un solo resultado.
 *
 * El catalogo es la rubrica de Multi Llantas armada a partir del recorrido de
 * fotos que mando el cliente (26-dic-2026): 31 criterios en 9 zonas, y cada
 * criterio trae la foto del recorrido de la que sale. Sustituye al catalogo de
 * 64 criterios del 11-dic, que media cosas que estas fotos no pueden mostrar.
 *
 * Los pesos por area se normalizan a 1 al cargar el modulo, porque el motor
 * exige que sumen 1; los pesos por criterio se normalizan igual dentro de su
 * area.
 *
 * No vive en Supabase a proposito: la prueba no debe depender de que exista un
 * cliente, una cuenta ni una rubrica configurada en la base.
 *
 * Los tres estados (`pass` / `fail` / `not_visible`) los pone el motor v3: un
 * criterio que la foto no permite ver no cuenta como falla ni como
 * cumplimiento, se excluye del promedio y se reporta como «no se ve».
 */

import type { ClientConfig, EvaluationArea, EvaluationCriterion } from '@/types/engine';

export const MVP_CLIENT_ID = 'multillantas-mvp';

type CriterionSeed = Omit<EvaluationCriterion, 'weight'> & { weight: number };

interface AreaSeed {
  id: string;
  name: string;
  description: string;
  /** Punto medio del rango de peso sugerido en el catálogo (porcentaje). */
  weight: number;
  criteria: CriterionSeed[];
}

/** Reparte los pesos para que sumen exactamente 1 dentro de su grupo. */
function normalize<T extends { weight: number }>(items: T[]): T[] {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  return items.map((item) => ({
    ...item,
    weight: Math.round((item.weight / total) * 1e6) / 1e6,
  }));
}


/**
 * Las 12 tomas del recorrido, tal como quedaron en el protocolo que vio el
 * cliente. `label` y `detail` son el texto que lee el promotor en la página: no
 * se renombran. `criteria` son los ids del catálogo que cubre cada toma; entre
 * las doce cubren los 31 criterios.
 */
export const MVP_TOMAS: ReadonlyArray<{
  id: string;
  label: string;
  detail: string;
  criteria: string[];
}> = [
  {
    id: 'toma_01_fachada_frente',
    label: 'Fachada de frente',
    detail: 'Desde la banqueta, de esquina a esquina, con el rótulo y las marcas legibles.',
    criteria: ['fachada_frente_completa'],
  },
  {
    id: 'toma_02_fachada_trasera_patio',
    label: 'Fachada trasera y patio trasero',
    detail: 'El inmueble por atrás y el patio de atrás, con lo que se guarda ahí.',
    criteria: ['patio_trasero_ordenado'],
  },
  {
    id: 'toma_03_estacionamiento_recepcion_patio',
    label: 'Estacionamiento, recepción de vehículos y patio frente',
    detail:
      'Desde la calle hacia adentro: el señalamiento de la Trimarca, la recepción de vehículos, el patio de enfrente y el área de atención a clientes.',
    criteria: ['recepcion_vehiculos_despejada'],
  },
  {
    id: 'toma_04_cuarto_residuos',
    label: 'Cuarto de residuos peligrosos',
    detail: 'El cuarto o jaula completo, con los contenedores dentro.',
    criteria: ['cuarto_residuos'],
  },
  {
    id: 'toma_05_taller_equipo',
    label: 'Taller y equipo',
    detail: 'El área de trabajo con la rampa, la alineadora y el otro perfil montados.',
    criteria: ['taller_equipo_ordenado'],
  },
  {
    id: 'toma_06_desmontadora_torno',
    label: 'Desmontadora y torno de rectificado',
    detail: 'Un encuadre donde se vean las dos máquinas; si el taller es grande, dos tomas.',
    criteria: ['torno_rectificado'],
  },
  {
    id: 'toma_07_almacen_entrada',
    label: 'Almacén: entrada y acomodo',
    detail: 'Desde la entrada del almacén, por el pasillo, con los anaqueles a los lados.',
    criteria: ['acomodo_producto_almacen'],
  },
  {
    id: 'toma_08_almacen_etiquetas',
    label: 'Almacén: etiquetas del producto',
    detail:
      'Plano cercano de una llanta con la etiqueta de Multillantas Nieto y la del fabricante legibles.',
    criteria: ['identificacion_fabricante'],
  },
  {
    id: 'toma_09_mostrador_caja_precios',
    label: 'Mostrador, caja y lista de precios',
    detail: 'Desde el lado del cliente: mostrador, caja y la lista de precios legible.',
    criteria: ['lista_precios'],
  },
  {
    id: 'toma_10_recepcion_asesor',
    label: 'Recepción con el asesor, uniforme y checador',
    detail: 'A quien atiende de frente y con el uniforme, y el checador con su registro del día.',
    criteria: ['asesor_uniformado'],
  },
  {
    id: 'toma_11_sala_banos_oficina',
    label: 'Sala de espera, baños y oficina',
    detail: 'Cuatro encuadres: la sala, el interior de cada baño y la oficina.',
    criteria: ['sala_espera'],
  },
  {
    id: 'toma_12_piso_venta_marca',
    label: 'Piso de venta: publicidad y material de marca',
    detail: 'De frente a la exhibición, con las tres marcas surtidas y la publicidad colgada.',
    criteria: ['tres_marcas_exhibidas'],
  },
];

/** `criterionId` → id de la toma que lo cubre. */
const TOMA_BY_CRITERION = new Map<string, string>(
  MVP_TOMAS.flatMap((toma) => toma.criteria.map((criterionId) => [criterionId, toma.id] as [string, string])),
);

const AREA_SEEDS: AreaSeed[] = [
  {
    id: 'fachada_y_estacionamiento',
    name: 'Fachada y estacionamiento',
    description: 'La calle y el acceso: cómo se ve el local desde afuera y dónde se reciben los vehículos.',
    weight: 14,
    criteria: [
      {
        id: 'fachada_frente_completa',
        name: 'Fachada de frente completa',
        type: 'binary',
        description: 'Debe mostrar: la fachada de calle, de esquina a esquina, con el rótulo y las marcas legibles. Incumple: rótulo incompleto, apagado, con letras faltantes o tapado por lonas, árboles o vehículos. Foto del recorrido: Fachada de frente.',
        critical: false,
        weight: 1,
        toma: 'toma_01_fachada_frente',
      },
      {
        id: 'fachada_trasera',
        name: 'Fachada trasera y parte trasera',
        type: 'binary',
        description: 'Debe mostrar: el inmueble por atrás: muros, portón y lo que se ve desde ahí. Incumple: muro dañado o con grafiti, portón roto o abierto, material acumulado. Foto del recorrido: Fachada trasera.',
        critical: false,
        weight: 1,
        toma: 'toma_02_fachada_trasera_patio',
      },
      {
        id: 'estacionamiento_trimarca',
        name: 'Estacionamiento identificado con la Trimarca',
        type: 'binary',
        description: 'Debe mostrar: el estacionamiento del cliente con el señalamiento de las tres marcas. Incumple: sin identificación, señal maltratada o de una sola marca. Foto del recorrido: Estacionamiento cliente con identificación de la Trimarca.',
        critical: false,
        weight: 1,
        toma: 'toma_03_estacionamiento_recepcion_patio',
      },
      {
        id: 'recepcion_vehiculos_despejada',
        name: 'Área de recepción de vehículos despejada',
        type: 'binary',
        description: 'Debe mostrar: la zona donde se reciben los vehículos. Incumple: bloqueada por llantas, vehículos inservibles o material. Foto del recorrido: Área de recepción de vehículos.',
        critical: false,
        weight: 1,
        toma: 'toma_03_estacionamiento_recepcion_patio',
      },
    ],
  },
  {
    id: 'patio',
    name: 'Patio',
    description: 'Los patios de paso y de guardado, y las áreas de servicio que dan a ellos.',
    weight: 12,
    criteria: [
      {
        id: 'patio_frente_ordenado',
        name: 'Patio frente ordenado',
        type: 'binary',
        description: 'Debe mostrar: el patio de enfrente con sus carriles de paso y salidas. Incumple: llantas apiladas fuera de lugar, vehículo detenido en la ruta, salida bloqueada. Foto del recorrido: Patio frente.',
        critical: false,
        weight: 1,
        toma: 'toma_03_estacionamiento_recepcion_patio',
      },
      {
        id: 'patio_trasero_ordenado',
        name: 'Patio parte trasera ordenada',
        type: 'binary',
        description: 'Debe mostrar: el patio de atrás con lo que ahí se guarda. Incumple: llantas sueltas, basura, material inservible acumulado. Foto del recorrido: Patio parte trasera.',
        critical: false,
        weight: 1,
        toma: 'toma_02_fachada_trasera_patio',
      },
      {
        id: 'atencion_clientes_patio',
        name: 'Área de atención a clientes en patio',
        type: 'binary',
        description: 'Debe mostrar: el área de atención con el asesor presente. Incumple: área ocupada con material o llantas; si no hay ninguna persona en cuadro, no se ve. Foto del recorrido: Área atención a clientes patio.',
        critical: false,
        weight: 1,
        toma: 'toma_03_estacionamiento_recepcion_patio',
      },
      {
        id: 'cuarto_residuos',
        name: 'Cuarto de residuos peligrosos en orden',
        type: 'binary',
        description: 'Debe mostrar: el cuarto o jaula de residuos y lo que contiene. Incumple: residuos fuera del área, contenedor sin identificar, desecho mezclado con material bueno. Foto del recorrido: Cuarto de residuos peligrosos.',
        critical: false,
        weight: 1,
        toma: 'toma_04_cuarto_residuos',
      },
    ],
  },
  {
    id: 'taller_y_equipo',
    name: 'Taller y equipo',
    description: 'Las bahías y el equipo de servicio: que esté completo, montado y en su lugar.',
    weight: 16,
    criteria: [
      {
        id: 'taller_equipo_ordenado',
        name: 'Taller y equipo ordenado',
        type: 'binary',
        description: 'Debe mostrar: el área de trabajo con herramienta y equipo en su lugar. Incumple: herramienta tirada, cables o mangueras en el paso, equipo tapado con material. Foto del recorrido: Taller y equipo.',
        critical: false,
        weight: 1,
        toma: 'toma_05_taller_equipo',
      },
      {
        id: 'rampa_alineadora',
        name: 'Rampa de alineación y alineadora completas',
        type: 'binary',
        description: 'Debe mostrar: la rampa y la alineadora montadas. Incumple: equipo desarmado, incompleto o fuera de servicio. Foto del recorrido: Equipo, rampa de alineación y alineadora.',
        critical: false,
        weight: 1,
        toma: 'toma_05_taller_equipo',
      },
      {
        id: 'alineadora_otro_perfil',
        name: 'Alineadora con el otro perfil disponible',
        type: 'binary',
        description: 'Debe mostrar: el perfil o adaptador para el otro tipo de rueda, montado. Incumple: perfil ausente o sin montar. Foto del recorrido: Alineadora otro perfil.',
        critical: false,
        weight: 1,
        toma: 'toma_05_taller_equipo',
      },
      {
        id: 'desmontadora',
        name: 'Desmontadora en condiciones',
        type: 'binary',
        description: 'Debe mostrar: la desmontadora completa con su área libre. Incumple: equipo incompleto, con partes en el piso, o el área saturada de llantas. Foto del recorrido: Equipo desmontadora.',
        critical: false,
        weight: 1,
        toma: 'toma_06_desmontadora_torno',
      },
      {
        id: 'torno_rectificado',
        name: 'Torno de rectificado',
        type: 'binary',
        description: 'Debe mostrar: el torno de discos completo y en su lugar. Incumple: ausente, desarmado o cubierto por material. Foto del recorrido: Equipo torno de rectificado.',
        critical: false,
        weight: 1,
        toma: 'toma_06_desmontadora_torno',
      },
    ],
  },
  {
    id: 'bodega_y_almacen',
    name: 'Bodega y almacén',
    description: 'El almacén por dentro: acomodo, pasillos y etiquetado del producto.',
    weight: 14,
    criteria: [
      {
        id: 'almacen_por_medida',
        name: 'Acomodo del almacén por medida',
        type: 'binary',
        description: 'Debe mostrar: los anaqueles con las llantas acomodadas por medida. Incumple: llantas revueltas de medida o marca, torres inclinadas, pasillo invadido. Foto del recorrido: Acomodo de almacén.',
        critical: false,
        weight: 1,
        toma: 'toma_07_almacen_entrada',
      },
      {
        id: 'acomodo_producto_almacen',
        name: 'Acomodo del producto de almacén',
        type: 'binary',
        description: 'Debe mostrar: cómo está acomodado el producto dentro del almacén. Incumple: producto en el piso, fuera de anaquel, apilado inseguro. Foto del recorrido: Acomodo de producto de almacén.',
        critical: false,
        weight: 1,
        toma: 'toma_07_almacen_entrada',
      },
      {
        id: 'entrada_almacen',
        name: 'Entrada del almacén despejada',
        type: 'binary',
        description: 'Debe mostrar: la entrada y el pasillo vistos desde la puerta. Incumple: entrada bloqueada por tarimas o llantas sueltas. Foto del recorrido: Entrada almacén.',
        critical: false,
        weight: 1,
        toma: 'toma_07_almacen_entrada',
      },
      {
        id: 'etiqueta_multillantas',
        name: 'Etiqueta de identificación del producto Multillantas Nieto',
        type: 'binary',
        description: 'Debe mostrar: una llanta con su etiqueta de Multillantas Nieto legible. Incumple: sin etiqueta, etiqueta de otra medida o de otro cliente. Foto del recorrido: Etiqueta de identificación del producto de Multillantas Nieto.',
        critical: false,
        weight: 1,
        toma: 'toma_08_almacen_etiquetas',
      },
      {
        id: 'identificacion_fabricante',
        name: 'Identificación del producto de fabricante',
        type: 'binary',
        description: 'Debe mostrar: la marca del fabricante visible en la llanta. Incumple: llanta sin identificación o marca ilegible. Foto del recorrido: Identificación del producto de fabricante.',
        critical: false,
        weight: 1,
        toma: 'toma_08_almacen_etiquetas',
      },
    ],
  },
  {
    id: 'mostrador_y_recepcion',
    name: 'Mostrador y recepción',
    description: 'Donde el cliente llega: mostrador, precios y quién lo atiende.',
    weight: 12,
    criteria: [
      {
        id: 'mostrador_ordenado',
        name: 'Mostrador de recepción ordenado',
        type: 'binary',
        description: 'Debe mostrar: el mostrador y la caja desde el lado del cliente. Incumple: papeles, refacciones o basura sobre el mostrador; caja desatendida y sin señalamiento. Foto del recorrido: Recepción mostrador.',
        critical: false,
        weight: 1,
        toma: 'toma_09_mostrador_caja_precios',
      },
      {
        id: 'lista_precios',
        name: 'Lista de precios a la vista del cliente',
        type: 'binary',
        description: 'Debe mostrar: la lista colocada donde el cliente la lee, con los precios legibles. Incumple: lista ausente, desactualizada, tapada o ilegible. Foto del recorrido: Lista de precios a la vista del cliente.',
        critical: false,
        weight: 1,
        toma: 'toma_09_mostrador_caja_precios',
      },
      {
        id: 'asesor_uniformado',
        name: 'Asesor de servicio uniformado en recepción',
        type: 'binary',
        description: 'Debe mostrar: a quien atiende, de frente, con el uniforme puesto. Incumple: sin uniforme, uniforme sucio o roto, o el área de recepción vacía. Foto del recorrido: Oficina de recepción y asesor de servicio uniformado.',
        critical: false,
        weight: 1,
        toma: 'toma_10_recepcion_asesor',
      },
    ],
  },
  {
    id: 'sala_de_espera_y_oficina',
    name: 'Sala de espera y oficina',
    description: 'El espacio donde el cliente espera y el área administrativa.',
    weight: 8,
    criteria: [
      {
        id: 'sala_espera',
        name: 'Sala de espera habilitada',
        type: 'binary',
        description: 'Debe mostrar: las sillas, la mesa y el espacio donde espera el cliente. Incumple: sillas rotas o faltantes, basura, llantas o material guardado en la sala. Foto del recorrido: Sala de espera.',
        critical: false,
        weight: 1,
        toma: 'toma_11_sala_banos_oficina',
      },
      {
        id: 'oficina_ordenada',
        name: 'Oficina ordenada',
        type: 'binary',
        description: 'Debe mostrar: el escritorio y el archivo de la oficina. Incumple: documentación amontonada, equipo inservible, sin espacio de trabajo. Foto del recorrido: Oficina.',
        critical: false,
        weight: 1,
        toma: 'toma_11_sala_banos_oficina',
      },
    ],
  },
  {
    id: 'banos',
    name: 'Baños',
    description: 'Los baños de clientes, por dentro.',
    weight: 9,
    criteria: [
      {
        id: 'bano_damas',
        name: 'Baño de damas en condiciones',
        type: 'binary',
        description: 'Debe mostrar: el interior del baño: sanitario, lavabo, espejo y bote. Incumple: falta de limpieza, papel o jabón, accesorios rotos o fuga. Foto del recorrido: Baño damas clientes.',
        critical: false,
        weight: 1,
        toma: 'toma_11_sala_banos_oficina',
      },
      {
        id: 'bano_caballeros',
        name: 'Baño de caballeros en condiciones',
        type: 'binary',
        description: 'Debe mostrar: el interior del baño: sanitario, lavabo, espejo y bote. Incumple: falta de limpieza, papel o jabón, accesorios rotos o fuga. Foto del recorrido: Baño caballeros clientes.',
        critical: false,
        weight: 1,
        toma: 'toma_11_sala_banos_oficina',
      },
      {
        id: 'bano_sala_espera',
        name: 'Baño de sala de espera en condiciones',
        type: 'binary',
        description: 'Debe mostrar: el interior del baño, no la puerta. Incumple: falta de limpieza, papel o jabón, accesorios rotos o fuga. Foto del recorrido: Baño sala espera.',
        critical: false,
        weight: 1,
        toma: 'toma_11_sala_banos_oficina',
      },
    ],
  },
  {
    id: 'personal',
    name: 'Personal',
    description: 'La imagen del equipo y su registro de asistencia.',
    weight: 8,
    criteria: [
      {
        id: 'uniforme_completo',
        name: 'Uniforme completo y limpio',
        type: 'binary',
        description: 'Debe mostrar: a la persona de frente, con el uniforme completo y el nombre visible. Incumple: sin uniforme, uniforme sucio o roto, uniforme incompleto. Foto del recorrido: Uniforme.',
        critical: false,
        weight: 1,
        toma: 'toma_10_recepcion_asesor',
      },
      {
        id: 'checador',
        name: 'Checador de entrada y salida del personal',
        type: 'binary',
        description: 'Debe mostrar: el checador instalado con su registro del día visible. Incumple: checador ausente, apagado o sin registro. Foto del recorrido: Checador de registros de entrada y salida del personal.',
        critical: false,
        weight: 1,
        toma: 'toma_10_recepcion_asesor',
      },
    ],
  },
  {
    id: 'exhibicion_y_marca',
    name: 'Exhibición y marca',
    description: 'La publicidad y el material de las tres marcas en el punto de venta.',
    weight: 7,
    criteria: [
      {
        id: 'publicidad_vigente',
        name: 'Publicidad vigente',
        type: 'binary',
        description: 'Debe mostrar: la manta o el vinil de la campaña actual, en fachada o piso de venta. Incumple: publicidad de campaña pasada, rota, despegada o de otra marca. Foto del recorrido: Publicidad vigente.',
        critical: false,
        weight: 1,
        toma: 'toma_12_piso_venta_marca',
      },
      {
        id: 'material_marca',
        name: 'Material de la marca colocado',
        type: 'binary',
        description: 'Debe mostrar: el material de Michelin, BFGoodrich y Uniroyal instalado: POP, exhibidores, cenefas. Incumple: material guardado, mal instalado o de campañas anteriores. Foto del recorrido: Material de la marca.',
        critical: false,
        weight: 1,
        toma: 'toma_12_piso_venta_marca',
      },
      {
        id: 'tres_marcas_exhibidas',
        name: 'Exhibición y surtido de las tres marcas',
        type: 'binary',
        description: 'Debe mostrar: el piso de venta con las tres marcas presentes y surtidas. Incumple: una marca ausente, sin surtido, o toda la exhibición en una sola. Foto del recorrido: Exhibición y surtido de las tres marcas.',
        critical: false,
        weight: 1,
        toma: 'toma_12_piso_venta_marca',
      },
    ],
  },
];

/** Lista corta para la prueba: un criterio por toma, el que una foto de esa toma sí puede probar. */
export const MVP_SHORT_LIST: ReadonlySet<string> = new Set([
  'fachada_frente_completa',
  'patio_trasero_ordenado',
  'recepcion_vehiculos_despejada',
  'cuarto_residuos',
  'taller_equipo_ordenado',
  'torno_rectificado',
  'acomodo_producto_almacen',
  'identificacion_fabricante',
  'lista_precios',
  'asesor_uniformado',
  'sala_espera',
  'tres_marcas_exhibidas',
]);

/**
 * Criterios reescritos para la lista corta: mismo id y misma toma, redacción que
 * una foto de esa toma sí puede contestar. El criterio original pedía cosas que
 * una foto no prueba (por ejemplo "de esquina a esquina") y el motor contestaba
 * "no se ve" aunque la toma estuviera hecha.
 */
const SHORT_LIST_REWRITES: Record<string, { name: string; description: string }> = {
  fachada_frente_completa: {
    name: 'Fachada: nombre y marca legibles',
    description:
      'Debe mostrar: la fachada con el nombre del negocio y al menos una marca de llanta legibles en la foto. Incumple: no se lee el nombre del negocio o no se lee ninguna marca. Foto del recorrido: Fachada de frente.',
  },
  patio_trasero_ordenado: {
    name: 'Patio trasero despejado',
    description:
      'Debe mostrar: el patio de atrás sin llantas, basura ni material acumulado. Incumple: hay llantas, basura o material tirado en el patio. Foto del recorrido: Fachada trasera y patio trasero.',
  },
  cuarto_residuos: {
    name: 'Contenedores de residuos a la vista',
    description:
      'Debe mostrar: los contenedores de residuos dentro del cuarto o jaula. Incumple: el cuarto no tiene contenedores o están fuera de él. Foto del recorrido: Cuarto de residuos peligrosos.',
  },
  lista_precios: {
    name: 'Lista de precios legible',
    description:
      'Debe mostrar: la lista de precios con importes legibles en la foto. Incumple: no hay lista de precios a la vista o no se leen los importes. Foto del recorrido: Mostrador, caja y lista de precios.',
  },
  sala_espera: {
    name: 'Sala de espera limpia y con asientos',
    description:
      'Debe mostrar: la sala de espera limpia y con asientos libres. Incumple: está sucia, con basura o sin asientos disponibles. Foto del recorrido: Sala de espera, baños y oficina.',
  },
};

const AREAS: EvaluationArea[] = normalize(
  AREA_SEEDS.map((area) => ({
    ...area,
    criteria: area.criteria.filter((criterion) => MVP_SHORT_LIST.has(criterion.id)),
  })).filter((area) => area.criteria.length > 0),
).map((area) => ({
  id: area.id,
  name: area.name,
  description: area.description,
  weight: area.weight,
  criteria: normalize(area.criteria).map((criterion) => ({
    ...criterion,
    ...(SHORT_LIST_REWRITES[criterion.id] ?? {}),
    toma: TOMA_BY_CRITERION.get(criterion.id),
  })),
}));

export const MULTILLANTAS_MVP_CONFIG: ClientConfig = {
  clientId: MVP_CLIENT_ID,
  clientName: 'Multi Llantas',
  industry: 'retail_btl',

  evaluationAreas: AREAS,

  globalScoringMethod: 'weighted',
  passingScore: 70,

  // Con 31 criterios repartidos en 9 áreas, 0.3 deja que una foto parcial
  // todavía dé veredicto sobre lo que sí se ve, sin pedir repetición por
  // criterios que la foto no puede juzgar (sistema, visita, set completo).
  minCoverage: 0.3,

  // La prueba no dispara escalaciones: solo califica la foto.
  escalationRules: [],

  industryContext:
    'Puntos de venta de llantas y servicio automotriz en México, con las marcas Michelin, BFGoodrich y Uniroyal. Un promotor visita la sucursal, toma fotos y la marca revisa si la ejecución en el punto de venta cumple.',
  customInstructions:
    'Responde en español de México, con frases cortas. Juzga solo lo que se ve en la foto; si el punto de venta no aparece o la toma no permite ver un criterio, márcalo como no se ve en lugar de suponer. Varios criterios piden dato del sistema, visita o el set completo de fotos: esos van como no se ve cuando la foto no alcanza.',

  version: 3,
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T21:45:00.000Z',
};

/** Tipos de foto que el motor reconoce, con la etiqueta que ve el usuario. */
export const MVP_PHOTO_TYPES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'general', label: 'No sé / otra' },
  { value: 'retail_shelf', label: 'Exhibición / anaquel' },
  { value: 'facade', label: 'Fachada' },
  { value: 'promotional', label: 'Promocional / manta' },
  { value: 'condition', label: 'Estado / limpieza' },
  { value: 'equipment', label: 'Equipo' },
];
