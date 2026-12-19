# Calibración del paso de decisión (Multi Llantas, 64 criterios)

Set sintético de 30 fotos con verdad de referencia conocida, para medir el paso
de decisión del motor en dos pasadas sin usar el motor viejo como juez.

## Qué hay aquí

- `set.json` — las 30 fotos: área, tipo, el prompt con que se generaron, los
  criterios visibles en esa toma con su estado esperado y los defectos
  inyectados. 10 fotos limpias (todo lo visible en cumple) y 20 con 2 a 4
  defectos, 51 `no_cumple` en total. Todo criterio que la foto no muestra vale
  `no_se_ve`. Cada foto se revisó a ojo después de generarla y la verdad se
  corrigió contra lo que la imagen muestra.
- `prompts/` — las versiones del bloque de reglas que se midieron.
- `correr.ts` — corre el paso de decisión contra el set y compara con la verdad.
- `resultados/` — la salida completa de cada versión: resumen, discrepancias
  criterio por criterio y el veredicto de las 64 preguntas en cada foto.

## Cómo se corre

```bash
OPENROUTER_API_KEY=... npx tsx scripts/calibracion/correr.ts \
  --set scripts/calibracion/set.json \
  --fotos /downloads \
  --out scripts/calibracion/resultados/medicion.json
```

Opciones: `--model` (default `typesafe/jev-1.16`), `--rules <archivo>` para
probar otra versión del prompt sin tocar el motor, `--solo-area` para juzgar
solo el área de la foto, `--concurrencia`, `--limite`.

## Métricas

- **Acuerdo en criterios visibles**: de los criterios que la foto sí muestra,
  cuántos veredictos coinciden con la verdad. Es el número que importa para el
  cliente.
- **Inventos**: criterios que la foto no muestra y el modelo marca `no_cumple`.
  Es una falla inventada contra la sucursal.
- **Ciegos**: criterios visibles que el modelo manda a `no_se_ve`.
- **Sobre rigor**: criterios que cumplen y el modelo marca `no_cumple`.
- **Falsos cumple**: defectos inyectados que el modelo deja pasar.

Cuatro criterios quedan fuera del conteo (`criterios_ambiguos` en `set.json`):
personal en mostrador, llantas fuera de lugar, bahías despejadas y precio de
servicios. En una toma general la zona se ve de lejos y las dos lecturas son
defendibles; contarlos como acierto o como invención sería inventar precisión.

## Resultado (18-dic-2026, Jev 1.16, 30 fotos, 64 preguntas por foto, 3 corridas por versión)

Promedio de tres corridas, con el rango entre corridas entre corchetes. Todas
las versiones se midieron contra la misma verdad corregida y con el mismo
catálogo; lo único que cambia es el bloque de reglas.

| Versión | Acuerdo en visibles | Fallas inventadas | Ciegos |
|---|---|---|---|
| v1 prompt actual | 76.9 % [76.3–77.5] | 47.0 [46–48] | 25.7 [25–27] |
| v2 reglas de evidencia | 76.5 % [75.7–76.9] | 38.7 [38–40] | 24.7 [24–25] |
| v3 anclaje de zonas | 80.7 % [79.9–81.7] | 87.0 [86–88] | 17.7 [17–19] |
| v4 zonas sin castigar ausencia | 77.7 % [76.3–79.9] | 38.7 [37–41] | 23.3 [21–25] |
| v6 v4 + regla anti invención | 77.1 % [76.9–77.5] | 35.0 [32–37] | 24.7 [24–25] |
| v6 en el código (esta rama) | 76.9 % [76.3–77.5] | 38.7 [36–41] | 24.7 [24–25] |
| solo el área de la foto | 72.5 % [72.0–73.5] | 1.3 [0–2] | 20.7 [20–21] |

Qué sostienen los números:

- **El acierto en criterios visibles no se mueve con el prompt.** Todas las
  versiones razonables caen entre 76.5 % y 77.7 %, y la dispersión entre
  corridas es de ±0.5 a ±1.5 puntos. La excepción es v3 (80.7 %), que compra ese
  punto y medio inventando el doble.
- **Las fallas inventadas sí bajan, y de forma medible.** De 47 [46–48] en el
  prompt actual a 35–39 en las versiones con regla anti invención: entre 18 % y
  25 % menos, con rangos que no se cruzan.
- **Acotar por área es otra palanca, no la misma.** Juzgando solo el área de la
  foto las fallas inventadas caen a 1.3, a cambio de 4.4 puntos de acierto.

## Qué es y qué no es este set

Es un set sintético de 30 fotos, tres por área, generadas para probar el
mecanismo: que el motor juzgue lo que la foto muestra, no invente en lo que no
muestra y no castigue lo que no se ve. **No es una validación para Multi
Llantas.** Las fotos no salen de sus sucursales, los defectos los inyecté yo y
la verdad de referencia la escribí yo revisando cada imagen. Sirve para comparar
versiones del prompt y modelos entre sí, no para prometerle al cliente un nivel
de acierto en su operación. Para eso hace falta un set con fotos reales de sus
sucursales y su propia revisión.

## Por qué falla donde falla

Al revisar las discrepancias visibles salen cuatro causas que no se arreglan con
prompt:

1. **El criterio pide un dato que la foto no trae.** `extintor_vigente` pide
   fecha legible y una toma abierta no la da; `pop_campana_mes` y
   `sin_material_anterior` piden saber cuál campaña está vigente;
   `identificacion_nombre` pide leer un gafete a distancia. En el set, el
   extintor se marcó `no_se_ve` en las tres fotos limpias de taller.
2. **El criterio pide reconocer un objeto concreto sin referencia.**
   `torquimetro_visible` no se distingue de otras llaves del tablero.
3. **Criterios que se solapan** y el modelo no separa: `pop_campana_mes` vs
   `pop_bien_instalado`, `manta_campana_vigente` vs `manta_promociones_correcta`,
   `precio_visible_torre` vs la etiqueta de medida.
4. **Criterios de zona que en una toma general se ven de lejos**, donde la
   lectura correcta es discutible (los cuatro de `criterios_ambiguos`).

## Dónde caen las fallas inventadas

En las 10 fotos limpias el modelo inventa 5 fallas en total (0.5 por foto, sobre
64 criterios): una sucursal en orden casi no recibe acusaciones falsas. Las otras
31–36 caen en fotos que sí tienen un defecto: cuando ya vio desorden en una zona,
lo contagia a criterios de zonas que no están en cuadro. Ese contagio, y no el
prompt, es lo que hay que atacar.

## Clasificador de zona (18-dic, segunda tanda)

Una sola llamada de decisiones con una pregunta binaria por área decide qué
zonas muestra la foto; el paso de decisión juzga solo esas áreas. Se mide con
`--auto-area` y el umbral con `--umbral`.

| Configuración | Acuerdo | Inventos | Costo/foto | Tiempo |
|---|---|---|---|---|
| 64 criterios | 72.2 % | 47 | $0.0112 | 605 ms |
| área correcta (oráculo) | 72.5 % | 1.3 | $0.0039 | 520 ms |
| área automática, umbral 0.3 | 67.1 % | 26 | $0.0095 | 1.1 s |
| área automática, umbral 0.5 | 64.6 % | 20 | $0.0088 | 1.1 s |
| área automática, umbral 0.7 | 62.9 % | 15 | $0.0083 | 1.1 s |
| área automática, umbral 0.85 | 53.1 % | 12 | $0.0079 | 1.0 s |

El acuerdo se mide sobre los criterios del área correcta en todos los casos,
para que las tres configuraciones sean comparables.

- Recuerdo del área correcta: 28/30 con umbral 0.5, 29/30 con 0.3, 22/30 con 0.85.
- 2.4 áreas por foto con umbral 0.5.
- La clasificación cuesta $0.00012 por foto y 0.5 s.
- Errores: la bodega con torres ordenadas se lee como exhibición; el área de
  espera vacía se lee como limpieza y pintura, porque lo que falla ahí es una
  ausencia y la zona no se reconoce por lo que le falta.

Conclusión: el clasificador es barato y recuerda bien, pero como reemplazo del
selector no alcanza. Las áreas se solapan a propósito (precios y POP viven en el
piso de venta) y los criterios transversales (iluminación, sucursal) viven
dentro de servicio y registro, así que se pierden cuando esa área no se
clasifica. Antes de quitar el selector hay que sacar esos criterios a un grupo
transversal y desambiguar los pares que se confunden.

## Clasificador de una sola área (prueba equivalente al selector)

Con `--top-area` el clasificador devuelve una sola área (la más probable) y el
motor filtra igual que el selector manual.

- Exactitud de la primera opción: **18/30 (60 %)**, igual en tres corridas.
- Errores, todos hacia la zona física grande: precios y POP → exhibición (5),
  pintura → taller (2), bodega → exhibición (2), servicio → limpieza (3).
- Punta a punta: 34.4 % de acuerdo [33.9–35.6], 8.0 inventos, 103.3 ciegos.
  Contra 72.5 % / 1.3 del selector con el área correcta y 76.9 % / 38.7 de
  juzgar las 64.

Las áreas de la rúbrica no son zonas: son atributos de una misma zona. Una foto
de torres es exhibición y precios a la vez. Por eso elegir una sola área pierde
criterios que la rúbrica quiere juzgar en esa foto, y un error de clasificación
pierde el área completa. Con este catálogo el selector no se puede quitar.

## Agregación por visita (18-dic, tercera tanda)

Una visita puede traer varias fotos del mismo punto de venta. Cada foto se
juzga con el motor en dos pasadas y los veredictos se juntan criterio por
criterio: una falla en cualquier foto manda; si ninguna falla y alguna cumple,
cumple; solo queda "no se ve" cuando ninguna foto lo muestra. El puntaje se
calcula una sola vez sobre lo agregado, con las mismas reglas de `scoreArea` y
`calculateGlobalScore`.

Medición: el set de 30 fotos agrupado en 10 visitas de 3 fotos por área, tres
corridas.

| Métrica | Por foto | Por visita |
|---|---|---|
| Criterios en "no se ve" dentro del área | 2.2 por foto | 1.3 por visita (−42 %) |
| Casos sin puntaje | 3 de 30 fotos | 0 de 10 visitas |
| Acuerdo en criterios visibles | 77.2 % | 77.1 % |

La agregación sí resuelve lo que se buscaba: quita el "sin puntaje" de la
página y recupera cuatro de cada diez criterios que una sola toma dejaba en "no
se ve". No mejora el acuerdo, y era de esperarse: juntar fotos no corrige un
veredicto equivocado, solo evita el "no se ve" cuando otra toma sí muestra el
criterio.

Código: `src/lib/engine/visit-aggregation.ts` (agregación y `analyzeVisit`),
`src/app/api/mvp/analyze-visit/route.ts` (endpoint de 1 a 5 fotos) y
`src/lib/engine/__tests__/visit-aggregation.test.ts`.

## Motor de hoy contra la verdad del set (18-dic, cuarta tanda)

Motor desplegado: una sola pasada con `google/gemini-3.1-flash-lite-preview`,
mismo prompt (`buildAnalysisPrompt`) y mismo parser. La llamada va por OpenRouter
porque la llave de Google AI no está en este entorno; el costo es el que reporta
OpenRouter. Tres corridas sobre las 30 fotos.

| Métrica | Hoy (Gemini flash lite, 1 pasada) | Nuevo (Jev + Luna, 2 pasadas) |
|---|---|---|
| Acuerdo en criterios visibles | 79.9 % [78.1–81.7] | 76.9 % [76.3–77.5] |
| Fallas inventadas | 28.7 [24–33] | 38.7 [36–41] |
| Criterios visibles en "no se ve" | 17.0 [15–18] | 24.7 [24–25] |
| Defectos reales que deja pasar | 15.3 [15–16] | 2.7 [2–3] |
| Falsos no_cumple sobre algo que cumple | 1.7 [1–3] | 11.7 [11–12] |
| Costo por foto | $0.00482 | $0.00037 |
| Tiempo por foto | 3.2 s | 0.6 s |

Nuevo contra hoy: coinciden en 79.6 % de los 1,800 criterios. La diferencia es
direccional: hoy dice "cumple" y el nuevo dice "no se ve" en 259 criterios, y
"no cumple" en 44. El motor de hoy es más indulgente; el nuevo, más estricto.

## Tabla completa de motores (18-dic, quinta tanda)

Tres corridas por motor, misma verdad, mismas 30 fotos. `fc` = defectos reales
que el motor deja pasar (dice cumple donde la verdad dice no cumple); `sr` =
falsos no_cumple sobre algo que sí cumple.

| Motor | Acuerdo visibles | Inventos | Ciegos | fc | sr | Costo/foto | Tiempo |
|---|---|---|---|---|---|---|---|
| Hoy (gemini-3.1-flash-lite, 1 pasada) | 79.9 % [78.1–81.7] | 28.7 | 17.0 | 15.3 | 1.7 | $0.00482 | 3.2 s |
| Jev 1.16 (2 pasadas) | 76.9 % [76.3–77.5] | 38.7 | 24.7 | 2.7 | 11.7 | $0.00037 | 0.6 s |
| Decision 1 | 70.6 % (determinista) | 77 | 33 | 9 | 11 | $0.00143 | 2.3 s |
| Decision 2 | 75.6 % (determinista) | 68 | 27 | 2 | 15 | $0.00143 | 1.7 s |
| Auto (openrouter/auto) | 75.6 % [75.0–76.9] | 21.7 | 21.0 | 2.3 | 6.7 | $0.00712 | 4.0 s |

Notas de método:

- Decision 1 y Decision 2 corrieron con la variante de prompt de su familia
  (`gemini`), que es la que el motor les asigna solo; Jev corrió con la variante
  calibrada (`v6`). Para separar modelo de prompt, Decision 1 y 2 se corrieron
  además con las reglas v6: 72.8 % / 54 inventos y 74.4 % / 68. El prompt explica
  parte de la diferencia, no toda.
- Decision 1 y 2 son deterministas: las tres corridas dan el mismo número.
- `openrouter/auto` no existe en el endpoint de decisiones (`400 Model
  openrouter/auto does not exist`). Se midió con la forma del motor de hoy: una
  sola llamada de chat con el catálogo completo y JSON de salida.
- Auto mandó las 90 peticiones (3 corridas × 30 fotos) al mismo modelo:
  `deepseek/deepseek-v4.1-flash-1214`. No rotó entre modelos.
