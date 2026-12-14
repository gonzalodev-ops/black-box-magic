/**
 * MVP — Prueba de evaluación de fotos para Multi Llantas
 *
 * Configuración fija del motor v3 para la prueba con el cliente: una sola foto
 * del punto de venta se juzga contra seis criterios y se devuelve el puntaje.
 *
 * No vive en Supabase a propósito: la prueba no debe depender de que exista un
 * cliente, una cuenta ni una rúbrica configurada en la base. Cuando Multi
 * Llantas tenga su configuración guardada, esta constante se reemplaza por
 * `getActiveConfig('multillantas')` sin cambiar la página.
 *
 * Los tres estados (`pass` / `fail` / `not_visible`) los pone el motor v3: un
 * criterio que la foto no permite ver no cuenta como falla ni como
 * cumplimiento, se excluye del promedio y se reporta como "no se ve".
 */

import type { ClientConfig } from '@/types/engine';

export const MVP_CLIENT_ID = 'multillantas-mvp';

/** Un sexto del peso del área por criterio (seis criterios con el mismo peso). */
const CRITERION_WEIGHT = 1 / 6;

export const MULTILLANTAS_MVP_CONFIG: ClientConfig = {
  clientId: MVP_CLIENT_ID,
  clientName: 'Multi Llantas',
  industry: 'retail_btl',

  evaluationAreas: [
    {
      id: 'punto_de_venta',
      name: 'Punto de venta',
      description:
        'Ejecución visual del punto de venta en una sola foto: producto, limpieza, orden, pintura, material de marca y promoción.',
      weight: 1,
      criteria: [
        {
          id: 'mercancia',
          name: 'Mercancía',
          type: 'binary',
          description:
            'Hay producto exhibido y disponible en el punto de venta: anaquel, exhibidor o piso con mercancía, sin espacios vacíos evidentes ni huecos en la exhibición.',
          weight: CRITERION_WEIGHT,
          critical: false,
        },
        {
          id: 'limpieza',
          name: 'Limpieza',
          type: 'binary',
          description:
            'El punto de venta y su alrededor están limpios: sin basura, polvo, derrames, manchas de aceite ni cajas vacías tiradas.',
          weight: CRITERION_WEIGHT,
          critical: false,
        },
        {
          id: 'orden',
          name: 'Orden',
          type: 'binary',
          description:
            'El producto y el mobiliario están ordenados y alineados: acomodados de frente, sin montones, sin cajas fuera de lugar ni material amontonado.',
          weight: CRITERION_WEIGHT,
          critical: false,
        },
        {
          id: 'pintura',
          name: 'Pintura',
          type: 'binary',
          description:
            'La pintura del punto de venta (muros, estructura, muebles, rejas) está en buen estado: sin descarapelado, oxidación ni manchas visibles.',
          weight: CRITERION_WEIGHT,
          critical: false,
        },
        {
          id: 'material_marca',
          name: 'Material de marca',
          type: 'binary',
          description:
            'Hay material de marca colocado y completo: letrero, viniles, cenefa, señalización o cabecera con el logotipo, y está en buen estado.',
          weight: CRITERION_WEIGHT,
          critical: false,
        },
        {
          id: 'manta_promociones',
          name: 'Manta de promociones',
          type: 'binary',
          description:
            'La manta o material de promoción está colocado y corresponde a la promoción vigente: sin manta vencida, rota o de otra campaña.',
          weight: CRITERION_WEIGHT,
          critical: false,
        },
      ],
    },
  ],

  globalScoringMethod: 'equal',
  passingScore: 70,

  // Con seis criterios, 0.3 deja que dos criterios visibles ya den veredicto.
  // Con uno solo visible el resultado sale inconcluso y se pide otra foto.
  minCoverage: 0.3,

  // La prueba no dispara escalaciones: solo califica la foto.
  escalationRules: [],

  industryContext:
    'Puntos de venta de llantas y servicio automotriz en México. Un promotor visita la sucursal, toma fotos y la marca revisa si la ejecución en el punto de venta cumple.',
  customInstructions:
    'Responde en español de México, con frases cortas. Juzga solo lo que se ve en la foto; si el punto de venta no aparece o la toma no permite ver un criterio, márcalo como no se ve en lugar de suponer.',

  version: 1,
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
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
