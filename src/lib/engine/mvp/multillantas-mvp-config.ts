/**
 * MVP — Prueba de evaluación de fotos para Multi Llantas
 *
 * Configuración fija del motor v3 para la prueba con el cliente: una sola foto
 * del punto de venta se juzga contra el catálogo completo de 64 criterios y se
 * devuelve el puntaje.
 *
 * El catálogo viene del documento «Catálogo de criterios para su rúbrica»
 * (Multi Llantas Nieto, 64 criterios en 11 áreas, 11-dic-2026). El motor admite
 * 10 áreas por cliente, así que las dos últimas del documento —«Servicio y
 * experiencia» y «Registro de la evidencia»— van fusionadas en una sola área,
 * que es justo lo que el propio documento sugiere. Quedan 10 áreas y 64
 * criterios, ninguno por encima del tope de 15 criterios por área.
 *
 * Los pesos por área son el punto medio del rango sugerido en el documento y se
 * normalizan a 1 al cargar el módulo, porque el motor exige que sumen 1. Los
 * pesos por criterio se normalizan igual dentro de su área.
 *
 * No vive en Supabase a propósito: la prueba no debe depender de que exista un
 * cliente, una cuenta ni una rúbrica configurada en la base. Cuando Multi
 * Llantas elija su rúbrica definitiva, esta constante se reemplaza por
 * `getActiveConfig('multillantas')` sin cambiar la página.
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

const AREA_SEEDS: AreaSeed[] = [
  {
    id: 'fachada_identidad',
    name: 'Fachada e identidad',
    description: 'Lo que el cliente ve desde la banqueta: rótulo, fachada, accesos y promocionales de piso.',
    weight: 10,
    criteria: [
      {
        id: 'rotulo_principal',
        name: 'Rótulo principal completo',
        type: 'binary',
        description: 'Que el rótulo tenga todas las letras y esté encendido. Se juzga de frente y de lejos.',
        critical: false,
        weight: 4,
      },
      {
        id: 'fachada_limpia',
        name: 'Fachada limpia y sin daño',
        type: 'binary',
        description: 'Manchas, grafiti, paneles rotos o golpeados en la fachada.',
        critical: false,
        weight: 3,
      },
      {
        id: 'manta_campana_vigente',
        name: 'Manta o vinil de campaña vigente',
        type: 'binary',
        description: 'Que sea la campaña del mes, sin roturas ni burbujas.',
        critical: false,
        weight: 3,
      },
      {
        id: 'accesos_despejados',
        name: 'Accesos y estacionamiento despejados',
        type: 'binary',
        description: 'Sin llantas, basura ni vehículos tapando la entrada.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'identidad_programa',
        name: 'Identidad del programa visible',
        type: 'binary',
        description: 'Placa o vinil de Michelin Car Service donde aplique.',
        critical: false,
        weight: 3,
      },
      {
        id: 'horario_telefono',
        name: 'Horario y teléfono a la vista',
        type: 'binary',
        description: 'Legibles desde la banqueta; pide toma de cerca.',
        critical: false,
        weight: 1.5,
      },
      {
        id: 'banderolas',
        name: 'Banderolas o promocionales de piso',
        type: 'binary',
        description: 'Presentes, completos y sin caerse.',
        critical: false,
        weight: 1.5,
      },
    ],
  },
  {
    id: 'exhibicion_surtido',
    name: 'Exhibición y surtido',
    description: 'Cómo está armado el piso de venta: torres, marcas, medidas y producto fuera de lugar.',
    weight: 18.5,
    criteria: [
      {
        id: 'torres_alineadas',
        name: 'Torres de llantas alineadas y estables',
        type: 'binary',
        description: 'Verticales, sin torres inclinadas ni llantas sueltas.',
        critical: false,
        weight: 5,
      },
      {
        id: 'separacion_medida_marca',
        name: 'Separación por medida y marca',
        type: 'binary',
        description: 'Cada torre con una medida; marcas sin mezclar.',
        critical: false,
        weight: 4,
      },
      {
        id: 'tres_marcas_piso',
        name: 'Las tres marcas presentes en piso',
        type: 'binary',
        description: 'Michelin, BFGoodrich y Uniroyal exhibidas. Solo se juzga si el ángulo cubre el piso.',
        critical: false,
        weight: 4,
      },
      {
        id: 'linea_premium_visible',
        name: 'Línea premium a la vista',
        type: 'binary',
        description: 'Michelin en altura y en posición frontal al cliente.',
        critical: false,
        weight: 4,
      },
      {
        id: 'profundidad_surtido',
        name: 'Profundidad de surtido por medida',
        type: 'count',
        description: 'Cuántas medidas distintas hay en piso. La foto da indicios; el conteo exacto sale del sistema.',
        critical: false,
        weight: 3,
      },
      {
        id: 'sin_llantas_fuera_lugar',
        name: 'Sin llantas fuera de lugar',
        type: 'binary',
        description: 'Pasillos, caja y área de espera libres de producto.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'exhibicion_camion',
        name: 'Exhibición de camión o agrícola',
        type: 'binary',
        description: 'Donde la sucursal maneje esas líneas.',
        critical: false,
        weight: 2,
      },
      {
        id: 'rines_accesorios',
        name: 'Rines y accesorios exhibidos',
        type: 'binary',
        description: 'Surtido visible y con precio.',
        critical: false,
        weight: 2,
      },
      {
        id: 'corte_tecnico',
        name: 'Corte o muestra técnica de llanta',
        type: 'binary',
        description: 'Display de banda de rodamiento para explicar.',
        critical: false,
        weight: 1.5,
      },
    ],
  },
  {
    id: 'precios_etiquetado',
    name: 'Precios y etiquetado',
    description: 'Que el precio esté visible, sea el vigente y corresponda al producto.',
    weight: 10,
    criteria: [
      {
        id: 'precio_visible_torre',
        name: 'Precio visible en cada torre',
        type: 'binary',
        description: 'Cada torre con al menos un precio legible.',
        critical: false,
        weight: 5,
      },
      {
        id: 'etiqueta_coincide',
        name: 'Etiqueta coincide con la llanta',
        type: 'binary',
        description: 'Medida y modelo de la etiqueta contra el producto. Depende de que la etiqueta esté enfocada.',
        critical: false,
        weight: 4,
      },
      {
        id: 'etiquetas_vigentes',
        name: 'Etiquetas vigentes',
        type: 'binary',
        description: 'Sin precios tachados, corregidos a mano o de campañas pasadas.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'precio_servicios',
        name: 'Precio de servicios de taller',
        type: 'binary',
        description: 'Alineación, balanceo e instalación a la vista.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'condiciones_promocion',
        name: 'Condiciones de la promoción',
        type: 'binary',
        description: 'Vigencia y restricciones escritas.',
        critical: false,
        weight: 1.5,
      },
      {
        id: 'precio_piso_vs_sistema',
        name: 'Precio de piso contra sistema',
        type: 'binary',
        description: 'Que el precio exhibido sea el que cobra el punto de venta. No se resuelve con foto: pide dato del sistema; sin ese dato, no se ve.',
        critical: false,
        weight: 1.5,
      },
    ],
  },
  {
    id: 'material_marca_promociones',
    name: 'Material de marca y promociones',
    description: 'POP de la campaña vigente, su instalación y la manta de promociones.',
    weight: 12.5,
    criteria: [
      {
        id: 'pop_campana_mes',
        name: 'POP de la campaña del mes',
        type: 'binary',
        description: 'Presente en piso y en mostrador.',
        critical: false,
        weight: 4,
      },
      {
        id: 'pop_bien_instalado',
        name: 'POP bien instalado',
        type: 'binary',
        description: 'Sin burbujas, torcido, incompleto o pegado encima de otro.',
        critical: false,
        weight: 3,
      },
      {
        id: 'sin_material_anterior',
        name: 'Sin material de campañas anteriores',
        type: 'binary',
        description: 'Nada de meses pasados en paredes o vitrina.',
        critical: false,
        weight: 3,
      },
      {
        id: 'manta_promociones_correcta',
        name: 'Manta de promociones correcta',
        type: 'binary',
        description: 'Medida, ubicación y tensión de la manta.',
        critical: false,
        weight: 3,
      },
      {
        id: 'senaletica_garantia',
        name: 'Señalética de garantía visible',
        type: 'binary',
        description: 'Garantía Michelin a la vista del cliente.',
        critical: false,
        weight: 1.5,
      },
      {
        id: 'material_red_camion',
        name: 'Material de Red de Servicio Camión',
        type: 'binary',
        description: 'Solo en sucursales con esa línea.',
        critical: false,
        weight: 2,
      },
      {
        id: 'rotulacion_unidad',
        name: 'Rotulación de la unidad de servicio',
        type: 'binary',
        description: 'Camioneta o grúa con marca y en buen estado.',
        critical: false,
        weight: 1.5,
      },
    ],
  },
  {
    id: 'limpieza_orden',
    name: 'Limpieza y orden',
    description: 'Piso, área de trabajo, mostrador, residuos y áreas de espera.',
    weight: 12.5,
    criteria: [
      {
        id: 'piso_barrido',
        name: 'Piso barrido y sin manchas',
        type: 'binary',
        description: 'Aceite, tierra o charcos en piso de venta y taller.',
        critical: false,
        weight: 4,
      },
      {
        id: 'area_trabajo_sin_herramienta',
        name: 'Área de trabajo sin herramienta tirada',
        type: 'binary',
        description: 'Herramienta en su lugar al momento de la foto.',
        critical: false,
        weight: 3,
      },
      {
        id: 'mostrador_ordenado',
        name: 'Mostrador ordenado',
        type: 'binary',
        description: 'Sin papelería acumulada ni objetos personales.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'manejo_residuos',
        name: 'Manejo de residuos',
        type: 'binary',
        description: 'Llantas, aceite y trapos en el contenedor designado.',
        critical: false,
        weight: 3,
      },
      {
        id: 'area_espera_limpia',
        name: 'Área de espera limpia',
        type: 'binary',
        description: 'Sillas, mesa y piso en condiciones.',
        critical: false,
        weight: 1.5,
      },
      {
        id: 'banos_condiciones',
        name: 'Baños en condiciones',
        type: 'binary',
        description: 'Solo si el set incluye foto de baño; si no hay foto, no se ve.',
        critical: false,
        weight: 2,
      },
    ],
  },
  {
    id: 'pintura_acabados',
    name: 'Pintura y acabados',
    description: 'Pintura de piso, líneas de bahías, muros, rejas y estado del piso.',
    weight: 6.5,
    criteria: [
      {
        id: 'pintura_piso_taller',
        name: 'Pintura de piso del taller',
        type: 'binary',
        description: 'Sin descascarar ni levantada en zonas de paso.',
        critical: false,
        weight: 3,
      },
      {
        id: 'lineas_piso',
        name: 'Líneas de piso completas',
        type: 'binary',
        description: 'Delimitación de bahías y cajones visible.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'muros_columnas',
        name: 'Muros y columnas pintados',
        type: 'binary',
        description: 'Sin graffiti, humedad ni parches sin pintar.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'rejas_portones',
        name: 'Rejas, portones y estructura',
        type: 'binary',
        description: 'Pintura y óxido en accesos de vehículos.',
        critical: false,
        weight: 1.5,
      },
      {
        id: 'piso_sin_hoyos',
        name: 'Piso sin hoyos ni desniveles',
        type: 'binary',
        description: 'Solo se confirma caminando el área; en una foto suele quedar como no se ve.',
        critical: false,
        weight: 1.5,
      },
    ],
  },
  {
    id: 'taller_equipo_seguridad',
    name: 'Taller, equipo y seguridad',
    description: 'Bahías, equipo de alineación y balanceo, extintor, rutas libres y protección del personal.',
    weight: 15,
    criteria: [
      {
        id: 'bahias_despejadas',
        name: 'Bahías ordenadas y despejadas',
        type: 'binary',
        description: 'Sin obstáculos ni material acumulado.',
        critical: false,
        weight: 4,
      },
      {
        id: 'equipo_alineacion_balanceo',
        name: 'Equipo de alineación y balanceo',
        type: 'binary',
        description: 'Presente y en condición de uso.',
        critical: false,
        weight: 3,
      },
      {
        id: 'extintor_vigente',
        name: 'Extintor visible y vigente',
        type: 'binary',
        description: 'Señalizado y con fecha legible; la fecha pide una toma cercana.',
        critical: false,
        weight: 3,
      },
      {
        id: 'torquimetro_visible',
        name: 'Torquímetro a la vista',
        type: 'binary',
        description: 'El equipo existe y está accesible; el uso se confirma en visita.',
        critical: false,
        weight: 3,
      },
      {
        id: 'rutas_salidas_libres',
        name: 'Rutas de paso y salidas libres',
        type: 'binary',
        description: 'Sin llantas ni equipo bloqueando.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'llantas_desecho_area',
        name: 'Llantas de desecho en su área',
        type: 'binary',
        description: 'Apartadas del piso de venta.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'equipo_proteccion',
        name: 'Equipo de protección en uso',
        type: 'binary',
        description: 'Guantes, calzado y lentes del técnico; si no hay personal en cuadro, no se ve.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'certificacion_personal',
        name: 'Certificación del personal',
        type: 'binary',
        description: 'TIA u otra, visible o en el registro. No se resuelve con foto: pide dato del sistema.',
        critical: false,
        weight: 1.5,
      },
    ],
  },
  {
    id: 'personal_imagen',
    name: 'Personal e imagen del equipo',
    description: 'Uniforme, presencia en piso, identificación y atención al cliente.',
    weight: 6,
    criteria: [
      {
        id: 'uniforme_completo',
        name: 'Uniforme completo y limpio',
        type: 'binary',
        description: 'Playera o camisa de la marca, en buen estado.',
        critical: false,
        weight: 3,
      },
      {
        id: 'personal_area_atencion',
        name: 'Personal en área de atención',
        type: 'binary',
        description: 'Alguien atendiendo mostrador o piso al momento de la foto.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'identificacion_nombre',
        name: 'Identificación con nombre',
        type: 'binary',
        description: 'Gafete o bordado legible; la foto da indicios y pide acercarse.',
        critical: false,
        weight: 1.5,
      },
      {
        id: 'atencion_cliente_curso',
        name: 'Atención al cliente en curso',
        type: 'binary',
        description: 'Asesor con cliente, sin distracciones; se confirma en visita.',
        critical: false,
        weight: 1.5,
      },
    ],
  },
  {
    id: 'bodega_almacen',
    name: 'Bodega y almacén',
    description: 'Cómo se guarda el inventario y si se puede trabajar en el almacén.',
    weight: 6.5,
    criteria: [
      {
        id: 'inventario_apilado',
        name: 'Inventario apilado por medida',
        type: 'binary',
        description: 'Torres estables y agrupadas.',
        critical: false,
        weight: 3,
      },
      {
        id: 'pasillos_transitables',
        name: 'Pasillos transitables',
        type: 'binary',
        description: 'Espacio libre para moverse y sacar producto.',
        critical: false,
        weight: 2,
      },
      {
        id: 'producto_danado_separado',
        name: 'Producto dañado separado',
        type: 'binary',
        description: 'Apartado y marcado.',
        critical: false,
        weight: 1.5,
      },
      {
        id: 'inventario_fisico_vs_sistema',
        name: 'Inventario físico contra sistema',
        type: 'binary',
        description: 'Conteo por medida contra existencias. No se resuelve con foto: pide dato del sistema.',
        critical: false,
        weight: 1.5,
      },
    ],
  },
  {
    id: 'servicio_registro',
    name: 'Servicio, experiencia y registro de la evidencia',
    description:
      'Fusión de las dos últimas áreas del catálogo («Servicio y experiencia» y «Registro de la evidencia»), como sugiere el propio documento para caber en las 10 áreas del motor: la experiencia del cliente y la calidad de la evidencia que la respalda.',
    weight: 11,
    criteria: [
      {
        id: 'area_espera_habilitada',
        name: 'Área de espera habilitada',
        type: 'binary',
        description: 'Asientos, agua o café disponibles.',
        critical: false,
        weight: 1.5,
      },
      {
        id: 'politicas_garantia_visibles',
        name: 'Políticas y garantía a la vista',
        type: 'binary',
        description: 'Material de garantía y devoluciones.',
        critical: false,
        weight: 1.5,
      },
      {
        id: 'evidencia_entrega_vehiculo',
        name: 'Evidencia de entrega del vehículo',
        type: 'binary',
        description: 'Checklist firmado o entrega de llave. No se resuelve con foto: pide visita.',
        critical: false,
        weight: 1.5,
      },
      {
        id: 'tipo_foto_reconocible',
        name: 'Tipo de foto reconocible',
        type: 'binary',
        description: 'El encuadre corresponde al tipo de foto declarado.',
        critical: false,
        weight: 3,
      },
      {
        id: 'sucursal_identificable',
        name: 'Sucursal identificable',
        type: 'binary',
        description: 'Por rótulo en cuadro o por la coordenada de la captura.',
        critical: false,
        weight: 2.5,
      },
      {
        id: 'fecha_hora_visita',
        name: 'Fecha y hora de la visita',
        type: 'binary',
        description: 'Coherentes con la ruta del supervisor. No se resuelve con foto: pide metadato de la captura.',
        critical: false,
        weight: 2,
      },
      {
        id: 'iluminacion_suficiente',
        name: 'Iluminación suficiente',
        type: 'binary',
        description: 'Se alcanza a juzgar color, manchas y letras.',
        critical: false,
        weight: 2,
      },
      {
        id: 'cobertura_set_completa',
        name: 'Cobertura completa del set',
        type: 'binary',
        description: 'Están todas las fotos que pide la visita. No se resuelve con una sola foto: pide el set completo.',
        critical: false,
        weight: 3,
      },
    ],
  },
];

const AREAS: EvaluationArea[] = normalize(AREA_SEEDS).map((area) => ({
  id: area.id,
  name: area.name,
  description: area.description,
  weight: area.weight,
  criteria: normalize(area.criteria),
}));

export const MULTILLANTAS_MVP_CONFIG: ClientConfig = {
  clientId: MVP_CLIENT_ID,
  clientName: 'Multi Llantas',
  industry: 'retail_btl',

  evaluationAreas: AREAS,

  globalScoringMethod: 'weighted',
  passingScore: 70,

  // Con 64 criterios repartidos en 10 áreas, 0.3 deja que una foto parcial
  // todavía dé veredicto sobre lo que sí se ve, sin pedir repetición por
  // criterios que la foto no puede juzgar (sistema, visita, set completo).
  minCoverage: 0.3,

  // La prueba no dispara escalaciones: solo califica la foto.
  escalationRules: [],

  industryContext:
    'Puntos de venta de llantas y servicio automotriz en México, con las marcas Michelin, BFGoodrich y Uniroyal. Un promotor visita la sucursal, toma fotos y la marca revisa si la ejecución en el punto de venta cumple.',
  customInstructions:
    'Responde en español de México, con frases cortas. Juzga solo lo que se ve en la foto; si el punto de venta no aparece o la toma no permite ver un criterio, márcalo como no se ve en lugar de suponer. Varios criterios piden dato del sistema, visita o el set completo de fotos: esos van como no se ve cuando la foto no alcanza.',

  version: 2,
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
