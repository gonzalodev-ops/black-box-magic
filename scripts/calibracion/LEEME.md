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

## Resultado (18-dic-2026, Jev 1.16, 30 fotos, 64 preguntas por foto)

| Versión | Acuerdo visibles | Inventos | Ciegos | Global |
|---|---|---|---|---|
| v1 prompt actual | 75.4 % | 42 | 27 | 82.4 % |
| v2 reglas de evidencia | 76.6 % | 45 | 24 | 83.0 % |
| v3 anclaje de zonas | 79.5 % | 86 | 19 | 80.7 % |
| v4 zonas sin castigar ausencia | 76.0 % | 41 | 26 | 83.4 % |
| v5 ancla de zona en la pregunta | 77.8 % | 51 | 22 | 83.5 % |
| v6 v5 + regla anti invención | 77.8 % | 51 | 23 | 82.7 % |
| final (v4 en el código) | 76.3–76.9 % | 36–41 | 23–24 | 83.4–83.7 % |

La misma versión repetida varía ±0.6 puntos de acuerdo y ±3 inventos, así que
ninguna de esas diferencias es señal. **El prompt no movió la aguja.**

Restringir las preguntas al área de la foto sí cambia el perfil: inventos de
36–41 a 1, y el acuerdo en visibles baja a 73.5 %. O sea, acotar el alcance
quita las fallas inventadas y no mejora el juicio criterio por criterio.
Prefijar la zona en la pregunta no cambia nada (74.3 % y 38 inventos).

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
