/**
 * Motor por evidencia — prompt del paso de descripción
 *
 * Una sola llamada por foto. El modelo no emite veredictos: llena el esquema de
 * evidencia observable. Todo lo que decide el resultado vive en `reglas.ts`.
 *
 * El prompt insiste en una sola frontera, que es la que separa una falla real de
 * una inventada: un campo ausente significa «no se alcanza a ver»; para decir
 * «lo busqué y no está» hay que escribir el objeto con `presente: false`. Las
 * reglas tratan esos dos casos distinto y nunca convierten un dato ausente en
 * una acusación.
 */

export const MODELO_EVIDENCIA_DEFAULT = 'google/gemini-2.5-flash-lite';

export function buildEvidenceSystemPrompt(): string {
  return [
    'Eres un inspector visual de puntos de venta de llantas en México.',
    'Tu trabajo NO es juzgar ni calificar: es describir con precisión lo que la foto muestra, para que otro sistema decida.',
    'Nunca escribas veredictos, opiniones, recomendaciones ni la palabra "cumple".',
    'Responde solo con el JSON del esquema, sin markdown y sin texto alrededor.',
  ].join(' ');
}

export function buildEvidencePrompt(): string {
  return `Describe lo que se ve en esta foto de un punto de venta de llantas (Multi Llantas: Michelin, BFGoodrich, Uniroyal).

## Reglas de la descripción

1. Llena solo lo que la foto muestra. Si un objeto o una zona no se distingue, omite ese campo por completo.
2. Para decir que algo FALTA usa "presente": false y añade "verificado_en" con el lugar concreto que revisaste (por ejemplo "la pared junto a la puerta", "todo el tablero de herramientas", "las paredes y la vitrina del piso"). Sin ese lugar, no escribas "presente": false: omite el campo. Si el objeto podría estar en otra pared, en otra torre o fuera del encuadre, OMITE el campo: eso es "no se ve", no una falla.
3. Lo mismo con las listas: escribe [] solo si miraste toda la zona y no hay ninguna pieza. Si la zona se ve a medias, omite la lista.
4. Si una persona se ve lejos, de espaldas o recortada y no distingues su uniforme, gafete o equipo, omite esos campos.
5. Cita los textos tal como se leen, sin corregirlos ni completarlos. Si un texto no se lee, no lo inventes.
6. No supongas lo que está fuera de cuadro. Una foto de fachada no dice nada del taller.
7. No cuentes como defecto lo que no ves. Si dudas entre dos lecturas, omite el campo.
8. "zonas" lleva solo las zonas del local que de verdad aparecen en cuadro.

## Zonas posibles (para "zonas")

- fachada: exterior del local, rótulo, paneles, accesos, banderolas, rejas.
- piso_venta: torres de llantas, exhibición, precios, POP, rines, piso de venta.
- mostrador_caja: mostrador, caja, área de espera.
- taller: bahías, equipo, extintor, herramientas, piso del taller.
- bodega: almacén, inventario.
- banos: baño.
- personal: aparece al menos una persona.
- unidad_servicio: camioneta o grúa de la marca.

## Esquema (llena solo lo que aplique)

{
  "zonas": ["piso_venta"],
  "iluminacion": "suficiente" | "insuficiente" | "dudosa",
  "rotulo_sucursal": "texto del rótulo de la sucursal si se lee, si no null",
  "textos": ["todos los textos que se alcanzan a leer"],
  "fachada": {
    "vista": "completa" | "parcial",
    "rotulo": {"presente": true, "texto": "lo que dice", "letras_faltantes": 0, "iluminado": true, "legible": true},
    "paneles": {"limpios": true, "danos": ["grafiti", "panel roto"]},
    "manta": {"presente": true, "texto": "lo que dice", "estado": "tensa" | "arrugada" | "rota" | "incompleta"},
    "manta_promociones": {"presente": true, "estado": "tensa" | "arrugada" | "rota", "ubicacion_correcta": true},
    "accesos": {"despejados": true, "obstaculos": ["llantas apiladas", "vehículo"]},
    "placa_programa": {"presente": true, "verificado_en": "junto a la puerta", "texto": "lo que dice"},
    "horario": {"presente": true, "legible": true},
    "banderolas": {"cantidad": 2, "en_pie": true, "completas": true, "verificado_en": "entrada"},
    "rejas": {"pintura_ok": true, "oxido": false}
  },
  "piso_venta": {
    "vista": "completa" | "parcial",
    "torres": [{"marca": "Michelin", "medida": "205/55R16", "marcas_mezcladas": false, "medida_unica": true, "alineada": true, "estable": true, "precio_legible": true, "etiqueta_legible": true, "etiqueta_medida": "205/55R16"}],
    "marcas": ["Michelin", "BFGoodrich", "Uniroyal"],
    "premium": {"en_altura": true, "frontal": true},
    "medidas_distintas": 4,
    "rines": {"presentes": true, "verificado_en": "muro derecho", "con_precio": true},
    "corte_tecnico": {"presente": false, "verificado_en": "junto a la caja"},
    "camion": {"presente": false, "verificado_en": "toda la nave"},
    "pop_verificado_en": "paredes, vitrina y mostrador",
    "pop": [{"soporte": "pared", "texto": "lo que dice", "estado": "plano" | "burbuja" | "torcido" | "incompleto", "campana": "vigente" | "anterior" | "no_se_sabe"}],
    "garantia": {"presente": true, "verificado_en": "pared del fondo", "legible": true},
    "red_camion": {"presente": false, "verificado_en": "paredes del piso"},
    "llantas_fuera": {"hay": false, "donde": ["pasillo"]},
    "piso": {"barrido": true, "manchas": ["aceite"]},
    "residuos": {"en_contenedor": true, "sueltos": ["llantas viejas"]},
    "precios": {"tachados": false, "corregidos_a_mano": false}
  },
  "mostrador": {
    "vista": "completa" | "parcial",
    "ordenado": true, "papeleria": false, "objetos_personales": false,
    "precio_servicios": {"presente": true, "verificado_en": "mostrador", "legible": true},
    "condiciones_promo": {"presente": true, "verificado_en": "mostrador", "vigencia_legible": true},
    "politicas": {"presente": true, "verificado_en": "mostrador"},
    "area_espera": {"habilitada": true, "limpia": true}
  },
  "taller": {
    "vista": "completa" | "parcial",
    "bahias": {"despejadas": true, "obstaculos": ["llantas"]},
    "equipo_alineacion": {"presente": true, "usable": true},
    "extintor": {"presente": true, "verificado_en": "pared junto a la puerta", "senalizado": true, "fecha_legible": false},
    "torquimetro": {"presente": false, "verificado_en": "tablero de herramientas"},
    "rutas": {"libres": true},
    "llantas_desecho": {"apartadas": true},
    "herramientas": {"en_su_lugar": true},
    "piso": {"pintura_ok": true, "lineas_ok": true, "hoyos": false}
  },
  "muros": {"pintados": true, "danos": ["grafiti", "humedad"]},
  "bodega": {
    "vista": "completa" | "parcial",
    "torres": [{"medida": "205/55R16", "estable": true, "alineada": true}],
    "pasillos": {"libres": true},
    "danado": {"separado": true, "marcado": true}
  },
  "banos": {"vista": "completa" | "parcial", "limpios": true, "insumos": true},
  "personas": [{"zona": "mostrador", "distancia": "cerca", "uniforme_marca": true, "uniforme_limpio": true, "gafete_legible": false, "atendiendo_cliente": true, "epp": ["guantes"]}],
  "unidad_servicio": {"presente": false, "rotulada": true, "estado_ok": true}
}

## Notas por campo

- "vista" de cada zona: "completa" si el encuadre cubre la zona entera (toda la fachada, todo el piso de venta que corresponde a esa toma, todo el mostrador); "parcial" si solo se ve un pedazo o el fondo. Una zona "parcial" no permite decir que algo falta.

- "torres": una entrada por torre de llantas en cuadro. "marcas_mezcladas" es true si esa torre tiene llantas de más de una marca; "medida_unica" es false si mezcla medidas.
- "pop": una entrada por cartel, póster o vinil de campaña. "campana" es "vigente" solo si el material dice la campaña actual; si parece de otro mes, "anterior"; si no se puede saber, "no_se_sabe".
- "precio_legible": true solo si se ve un importe en pesos en esa torre.
- "extintor.fecha_legible": true solo si la etiqueta de fecha se alcanza a leer.
- "personas": una entrada por persona visible. "distancia" es "cerca" solo si se distingue su ropa y su gafete; si se ve lejos o de espaldas, "lejos".
- "residuos.sueltos": solo llantas viejas, aceite o trapos fuera de su contenedor. La basura común no cuenta.
- "rotulo_sucursal": el texto del rótulo principal de la sucursal, solo si se lee.

## Salida

Responde solo el JSON, sin explicación y sin markdown. Incluye únicamente las claves que apliquen a lo que la foto muestra: no repitas el esquema completo ni escribas claves vacías o en null. Si una zona no aparece, no la incluyas ni en "zonas" ni como bloque.`;
}

/** Extrae el JSON de la respuesta del modelo, tolerando cercas de markdown. */
export function extraerJson(texto: string): unknown {
  const limpio = texto
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  try {
    return JSON.parse(limpio);
  } catch {
    const inicio = limpio.indexOf('{');
    const fin = limpio.lastIndexOf('}');
    if (inicio >= 0 && fin > inicio) {
      try {
        return JSON.parse(limpio.slice(inicio, fin + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}
