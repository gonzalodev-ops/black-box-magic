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
    criteria: ['fachada_trasera', 'patio_trasero_ordenado'],
  },
  {
    id: 'toma_03_estacionamiento_recepcion_patio',
    label: 'Estacionamiento, recepción de vehículos y patio frente',
    detail:
      'Desde la calle hacia adentro: el señalamiento de la Trimarca, la recepción de vehículos, el patio de enfrente y el área de atención a clientes.',
    criteria: [
      'estacionamiento_trimarca',
      'recepcion_vehiculos_despejada',
      'patio_frente_ordenado',
      'atencion_clientes_patio',
    ],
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
    criteria: ['taller_equipo_ordenado', 'rampa_alineadora', 'alineadora_otro_perfil'],
  },
  {
    id: 'toma_06_desmontadora_torno',
    label: 'Desmontadora y torno de rectificado',
    detail: 'Un encuadre donde se vean las dos máquinas; si el taller es grande, dos tomas.',
    criteria: ['desmontadora', 'torno_rectificado'],
  },
  {
    id: 'toma_07_almacen_entrada',
    label: 'Almacén: entrada y acomodo',
    detail: 'Desde la entrada del almacén, por el pasillo, con los anaqueles a los lados.',
    criteria: ['almacen_por_medida', 'acomodo_producto_almacen', 'entrada_almacen'],
  },
  {
    id: 'toma_08_almacen_etiquetas',
    label: 'Almacén: etiquetas del producto',
    detail:
      'Plano cercano de una llanta con la etiqueta de Multillantas Nieto y la del fabricante legibles.',
    criteria: ['etiqueta_multillantas', 'identificacion_fabricante'],
  },
  {
    id: 'toma_09_mostrador_caja_precios',
    label: 'Mostrador, caja y lista de precios',
    detail: 'Desde el lado del cliente: mostrador, caja y la lista de precios legible.',
    criteria: ['mostrador_ordenado', 'lista_precios'],
  },
  {
    id: 'toma_10_recepcion_asesor',
    label: 'Recepción con el asesor, uniforme y checador',
    detail: 'A quien atiende de frente y con el uniforme, y el checador con su registro del día.',
    criteria: ['asesor_uniformado', 'uniforme_completo', 'checador'],
  },
  {
    id: 'toma_11_sala_banos_oficina',
    label: 'Sala de espera, baños y oficina',
    detail: 'Cuatro encuadres: la sala, el interior de cada baño y la oficina.',
    criteria: ['sala_espera', 'oficina_ordenada', 'bano_damas', 'bano_caballeros', 'bano_sala_espera'],
  },
  {
    id: 'toma_12_piso_venta_marca',
    label: 'Piso de venta: publicidad y material de marca',
    detail: 'De frente a la exhibición, con las tres marcas surtidas y la publicidad colgada.',
    criteria: ['publicidad_vigente', 'material_marca', 'tres_marcas_exhibidas'],
  },
];

/** `criterionId` → id de la toma que lo cubre. */
const TOMA_BY_CRITERION = new Map<string, string>(
  MVP_TOMAS.flatMap((toma) => toma.criteria.map((criterionId) => [criterionId, toma.id] as [string, string])),
);

const AREA_SEEDS: AreaSeed[] = [
  {
    id: 'fachada_estacionamiento',
    name: 'Fachada y estacionamiento',
    description: 'La calle y el acceso: cómo se ve el local desde afuera y donde se reciben los vehículos.',
    weight: 14,
    criteria: [
      {
        id: 'fachada_frente_completa',
        name: 'Fachada de frente completa',
        type: 'binary',
        description: 'Debe mostrar la fachada de calle completa, con rótulo y marcas legibles. Incumple con rótulo incompleto, apagado, con letras faltantes o tapado. Foto del recorrido: Fachada de frente.',
        critical: false,
        weight: 1,
      },
      {
        id: 'fachada_trasera',
        name: 'Fachada trasera',
        type: 'binary',
        description: 'Debe mostrar el inmueble por atras: muros y porton. Incumple con muro dañado o con grafiti, porton roto o abierto. Foto del recorrido: Fachada trasera.',
        critical: false,
        weight: 1,
      },
      {
        id: 'estacionamiento_trimarca',
        name: 'Estacionamiento identificado con la Trimarca',
        type: 'binary',
        description: 'Debe mostrar el estacionamiento con el señalamiento de las tres marcas. Incumple sin identificación o con la señal maltratada. Foto del recorrido: Estacionamiento cliente con identificación de la Trimarca.',
        critical: false,
        weight: 1,
      },
      {
        id: 'recepcion_vehiculos_despejada',
        name: 'Area de recepción de vehículos despejada',
        type: 'binary',
        description: 'Debe mostrar la zona de recepción de vehículos. Incumple bloqueada por llantas o material. Foto del recorrido: Area de recepción de vehículos.',
        critical: false,
        weight: 1,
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
        description: 'Debe mostrar los carriles de paso y salidas del patio frontal. Incumple con llantas fuera de lugar o salida bloqueada. Foto del recorrido: Patio frente.',
        critical: false,
        weight: 1,
      },
      {
        id: 'patio_trasero_ordenado',
        name: 'Patio trasero ordenado',
        type: 'binary',
        description: 'Debe mostrar lo que se guarda atras. Incumple con llantas sueltas, basura o material inservible. Foto del recorrido: Patio parte trasera.',
        critical: false,
        weight: 1,
      },
      {
        id: 'atencion_clientes_patio',
        name: 'Area de atención a clientes en patio',
        type: 'binary',
        description: 'Debe mostrar el área con el asesor presente. Incumple ocupada con material; sin persona en cuadro es no se ve. Foto del recorrido: Area atención a clientes patio.',
        critical: false,
        weight: 1,
      },
      {
        id: 'cuarto_residuos',
        name: 'Cuarto de residuos peligrosos en orden',
        type: 'binary',
        description: 'Debe mostrar el cuarto y su contenido. Incumple con residuos fuera del área o contenedor sin identificar. Foto del recorrido: Cuarto de residuos peligrosos.',
        critical: false,
        weight: 1,
      },
    ],
  },
  {
    id: 'taller_equipo',
    name: 'Taller y equipo',
    description: 'Las bahías y el equipo de servicio: que esté completo, montado y en su lugar.',
    weight: 16,
    criteria: [
      {
        id: 'taller_equipo_ordenado',
        name: 'Taller y equipo ordenado',
        type: 'binary',
        description: 'Debe mostrar herramienta y equipo en su lugar. Incumple con herramienta tirada o cables en el paso. Foto del recorrido: Taller y equipo.',
        critical: false,
        weight: 1,
      },
      {
        id: 'rampa_alineadora',
        name: 'Rampa de alineación y alineadora completas',
        type: 'binary',
        description: 'Debe mostrar la rampa y la alineadora montadas. Incumple con equipo desarmado o fuera de servicio. Foto del recorrido: Equipo, rampa de alineación y alineadora.',
        critical: false,
        weight: 1,
      },
      {
        id: 'alineadora_otro_perfil',
        name: 'Alineadora con el otro perfil disponible',
        type: 'binary',
        description: 'Debe mostrar el perfil para el otro tipo de rueda. Incumple con perfil ausente o sin montar. Foto del recorrido: Alineadora otro perfil.',
        critical: false,
        weight: 1,
      },
      {
        id: 'desmontadora',
        name: 'Desmontadora en condiciones',
        type: 'binary',
        description: 'Debe mostrar la desmontadora completa y su área libre. Incumple con equipo incompleto o área saturada. Foto del recorrido: Equipo desmontadora.',
        critical: false,
        weight: 1,
      },
      {
        id: 'torno_rectificado',
        name: 'Torno de rectificado',
        type: 'binary',
        description: 'Debe mostrar el torno de discos completo en su lugar. Incumple ausente, desarmado o cubierto. Foto del recorrido: Equipo torno de rectificado.',
        critical: false,
        weight: 1,
      },
    ],
  },
  {
    id: 'bodega_almacen',
    name: 'Bodega y almacén',
    description: 'El almacén por dentro: acomodo, pasillos y etiquetado del producto.',
    weight: 14,
    criteria: [
      {
        id: 'almacen_por_medida',
        name: 'Acomodo del almacén por medida',
        type: 'binary',
        description: 'Debe mostrar anaqueles con llantas por medida. Incumple con llantas revueltas, torres inclinadas o pasillo invadido. Foto del recorrido: Acomodo de almacén y Almacén.',
        critical: false,
        weight: 1,
      },
      {
        id: 'acomodo_producto_almacen',
        name: 'Acomodo del producto de almacén',
        type: 'binary',
        description: 'Debe mostrar el producto dentro del almacén. Incumple con producto en el piso o apilado inseguro. Foto del recorrido: Acomodo de producto de almacén.',
        critical: false,
        weight: 1,
      },
      {
        id: 'entrada_almacen',
        name: 'Entrada del almacén despejada',
        type: 'binary',
        description: 'Debe mostrar la entrada y el pasillo desde la puerta. Incumple con entrada bloqueada por tarimas o llantas. Foto del recorrido: Entrada almacén.',
        critical: false,
        weight: 1,
      },
      {
        id: 'etiqueta_multillantas',
        name: 'Etiqueta de identificación Multillantas Nieto',
        type: 'binary',
        description: 'Debe mostrar una llanta con su etiqueta legible. Incumple sin etiqueta o con etiqueta de otra medida. Foto del recorrido: Etiqueta de identificación del producto de Multillantas Nieto.',
        critical: false,
        weight: 1,
      },
      {
        id: 'identificacion_fabricante',
        name: 'Identificación del producto de fabricante',
        type: 'binary',
        description: 'Debe mostrar la marca del fabricante visible. Incumple sin identificación o ilegible. Foto del recorrido: Identificación del producto de fabricante.',
        critical: false,
        weight: 1,
      },
    ],
  },
  {
    id: 'mostrador_recepcion',
    name: 'Mostrador y recepción',
    description: 'Donde el cliente llega: mostrador, precios y quien lo atiende.',
    weight: 12,
    criteria: [
      {
        id: 'mostrador_ordenado',
        name: 'Mostrador de recepción ordenado',
        type: 'binary',
        description: 'Debe mostrar el mostrador y la caja desde el lado del cliente. Incumple con papeles, refacciones o basura encima. Foto del recorrido: Recepción mostrador y Mostrador recepción clientes Mayoreo.',
        critical: false,
        weight: 1,
      },
      {
        id: 'lista_precios',
        name: 'Lista de precios a la vista',
        type: 'binary',
        description: 'Debe mostrar la lista donde el cliente la lee, legible. Incumple ausente, desactualizada, tapada o ilegible. Foto del recorrido: Lista de precios a la vista del cliente.',
        critical: false,
        weight: 1,
      },
      {
        id: 'asesor_uniformado',
        name: 'Asesor de servicio uniformado en recepción',
        type: 'binary',
        description: 'Debe mostrar a quien atiende, de frente, con uniforme. Incumple sin uniforme, uniforme sucio o roto. Foto del recorrido: Oficina de recepción y asesor de servicio uniformado.',
        critical: false,
        weight: 1,
      },
    ],
  },
  {
    id: 'sala_espera_oficina',
    name: 'Sala de espera y oficina',
    description: 'El espacio donde el cliente espera y el área administrativa.',
    weight: 8,
    criteria: [
      {
        id: 'sala_espera',
        name: 'Sala de espera habilitada',
        type: 'binary',
        description: 'Debe mostrar sillas, mesa y espacio de espera. Incumple con sillas rotas, basura o material guardado. Foto del recorrido: Sala de espera.',
        critical: false,
        weight: 1,
      },
      {
        id: 'oficina_ordenada',
        name: 'Oficina ordenada',
        type: 'binary',
        description: 'Debe mostrar escritorio y archivo. Incumple con documentación amontonada o sin espacio de trabajo. Foto del recorrido: Oficina.',
        critical: false,
        weight: 1,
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
        description: 'Debe mostrar el interior: sanitario, lavabo, espejo y bote. Incumple con falta de limpieza, sin papel o jabón, o accesorios rotos. Foto del recorrido: Baño damas clientes.',
        critical: false,
        weight: 1,
      },
      {
        id: 'bano_caballeros',
        name: 'Baño de caballeros en condiciones',
        type: 'binary',
        description: 'Debe mostrar el interior del baño. Incumple con falta de limpieza, sin papel o jabón, o accesorios rotos. Foto del recorrido: Baño caballeros clientes.',
        critical: false,
        weight: 1,
      },
      {
        id: 'bano_sala_espera',
        name: 'Baño de sala de espera en condiciones',
        type: 'binary',
        description: 'Debe mostrar el interior del baño, no la puerta. Incumple con falta de limpieza, sin papel o jabón, o accesorios rotos. Foto del recorrido: Baño sala espera.',
        critical: false,
        weight: 1,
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
        description: 'Debe mostrar a la persona de frente con uniforme completo y nombre visible. Incumple sin uniforme, sucio, roto o incompleto. Foto del recorrido: Uniforme.',
        critical: false,
        weight: 1,
      },
      {
        id: 'checador',
        name: 'Checador de entrada y salida',
        type: 'binary',
        description: 'Debe mostrar el checador con su registro del día. Incumple ausente, apagado o sin registro. Foto del recorrido: Checador de registros de entrada y salida del personal.',
        critical: false,
        weight: 1,
      },
    ],
  },
  {
    id: 'exhibicion_marca',
    name: 'Exhibición y marca',
    description: 'La publicidad y el material de las tres marcas en el punto de venta.',
    weight: 7,
    criteria: [
      {
        id: 'publicidad_vigente',
        name: 'Publicidad vigente',
        type: 'binary',
        description: 'Debe mostrar la manta o vinil de la campaña actual. Incumple con campaña pasada, rota o de otra marca. Foto del recorrido: Publicidad vigente.',
        critical: false,
        weight: 1,
      },
      {
        id: 'material_marca',
        name: 'Material de la marca colocado',
        type: 'binary',
        description: 'Debe mostrar material de Michelin, BFGoodrich y Uniroyal instalado. Incumple guardado, mal instalado o de campañas viejas. Foto del recorrido: Material de la marca.',
        critical: false,
        weight: 1,
      },
      {
        id: 'tres_marcas_exhibidas',
        name: 'Exhibición y surtido de las tres marcas',
        type: 'binary',
        description: 'Debe mostrar las tres marcas presentes y surtidas. Incumple con una marca ausente o sin surtido. Foto del recorrido: Exhibición y surtido de las tres marcas.',
        critical: false,
        weight: 1,
      },
    ],
  },
];

const AREAS: EvaluationArea[] = normalize(AREA_SEEDS).map((area) => ({
  id: area.id,
  name: area.name,
  description: area.description,
  weight: area.weight,
  criteria: normalize(area.criteria).map((criterion) => ({
    ...criterion,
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
