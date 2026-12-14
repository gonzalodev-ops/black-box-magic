# Punto de venta y visita

> Entidad mínima para agrupar las fotos de campo por sucursal y por visita, con
> fecha y auditor. Migración: `supabase/migrations/011_create_bbm_stores_and_visits.sql`.
> Pruebas: `supabase/tests/run-011.sh` y `src/lib/visits/__tests__/`.

## Qué cambia

Antes: la sucursal era texto libre (`bbm_incidences.store_name`, `bbm_ubiqo_captures.ubiqo_alias`)
y la unidad era la foto suelta colgada de un planograma. No había forma de rankear
sucursales ni de llevar histórico por sucursal.

Ahora: dos tablas nuevas y una columna nullable en las dos tablas de fotos.

| Tabla | Qué es | Clave |
|---|---|---|
| `bbm_stores` | Una sucursal (punto de venta) de un cliente | `unique (client_id, name_key)` · `unique (client_id, code)` cuando hay código |
| `bbm_visits` | Una visita de campo: una captura, un auditor, una fecha | `unique (client_id, source_ref)` cuando `source_ref` no es null |
| `bbm_ubiqo_captures.visit_id` | La visita a la que pertenece la foto | FK nullable a `bbm_visits` |
| `bbm_incidences.visit_id` | La visita a la que pertenece la captura comparada | FK nullable a `bbm_visits` |

Lo que ya existía sigue funcionando igual: no se renombró ni se quitó ninguna
columna, ninguna ruta cambió y ninguna fila se movió de lugar.

## 1. Modelo

### `bbm_stores` — sucursal

| Columna | Tipo | Nota |
|---|---|---|
| `id` | UUID PK | |
| `client_id` | UUID NOT NULL FK → `bbm_clients(id)` | mismo ancla de tenencia que `bbm_incidences`, `bbm_ubiqo_captures` y `bbm_planograms` |
| `code` | TEXT | número/clave de tienda del cliente (`'0451'`), opcional |
| `name` | TEXT NOT NULL | nombre visible |
| `name_key` | TEXT NOT NULL | `lower(btrim(name))` — clave de dedupe |
| `active` | BOOLEAN NOT NULL DEFAULT true | una sucursal cerrada no se borra, se desactiva |
| `created_at`, `updated_at` | TIMESTAMPTZ | |

El dedupe va por `name_key` y no por `name` para que "Soriana Centro" y
"soriana centro  " no se conviertan en dos sucursales. La regla de normalización
es exactamente `lower(btrim(...))`, la misma que usa `src/lib/visits/keys.ts`
del lado de la app: si una cambia, la otra también.

### `bbm_visits` — visita

| Columna | Tipo | Nota |
|---|---|---|
| `id` | UUID PK | |
| `client_id` | UUID NOT NULL FK → `bbm_clients(id)` | |
| `store_id` | UUID FK → `bbm_stores(id)` ON DELETE SET NULL | **nullable** (ver §4) |
| `visited_at` | TIMESTAMPTZ NOT NULL | fecha de la captura; cae a `created_at` y luego a `now()` |
| `auditor` | TEXT | quién auditó: en Ubiqo, el alias del promotor |
| `source` | TEXT NOT NULL DEFAULT `'ubiqo'` | `ubiqo` \| `manual` (CHECK; un valor nuevo requiere migración) |
| `source_ref` | TEXT | identificador de origen normalizado: el UUID de la captura Ubiqo |
| `created_at` | TIMESTAMPTZ | |

**Por qué `source_ref` y no `ubiqo_grupo`:** la visita tiene que poder nacer de
cualquiera de las dos tablas de fotos. `bbm_ubiqo_captures.ubiqo_grupo` es UUID y
`bbm_incidences.ubiqo_capture_id` es TEXT, y las dos traen el mismo UUID de
captura. Un solo `source_ref` TEXT normalizado los une: las fotos y la incidencia
comparada de una misma captura caen en **una** visita, no en dos.

Una visita sin `source_ref` (captura manual, sin folio) no se deduplica: puede
haber varias el mismo día en la misma sucursal.

### Por qué no una tabla de auditores

El auditor es una persona de campo, no un usuario de la aplicación: no tiene
correo ni sesión, y `bbm_users` modela usuarios de la app con rol y tenencia. Se
guarda como texto (`auditor`) y se deja para cuando exista el padrón de personal
de campo. Un JOIN contra `bbm_users` habría sido una relación falsa.

## 2. Cómo se cuelga cada foto

`visit_id` es **nullable**. Eso es lo que permite que las fotos y capturas que
ya existen sigan funcionando sin reescribirlas: si una fila no puede resolverse,
se queda en `NULL` en lugar de inventar una visita.

Para que las fotos nuevas no dependan de cambios en el pipeline, la migración
instala dos triggers `BEFORE INSERT`:

- `trg_ubiqo_captures_set_visit` en `bbm_ubiqo_captures`: resuelve o crea la
  visita de `(client_id, ubiqo_grupo)` con `photo_captured_at` y `ubiqo_alias`.
- `trg_incidences_set_visit` en `bbm_incidences`: lo mismo con
  `(client_id, ubiqo_capture_id)`, `photo_captured_at` y `promoter_name`.

Los dos llaman a `bbm_ensure_visit(client_id, source_ref, visited_at, auditor)`,
que es idempotente (busca, si no existe inserta con `ON CONFLICT DO NOTHING` y
reintenta la lectura si otra transacción ganó la carrera). Los triggers:

- respetan un `visit_id` explícito: si la fila ya lo trae, no lo tocan;
- no crean visita si falta `client_id` (tenant sin resolver) o el identificador
  de captura;
- completan `auditor` cuando la visita se creó antes sin él.

Esto deja `src/lib/pipeline/*` intacto, que es lo que los otros dos PR abiertos
están tocando. Si más adelante se quiere el alta explícita en el ingest,
`bbm_ensure_visit` ya está disponible como función de base.

## 3. Tenencia: `bbm_clients` (UUID) vs `bbm_client_configs` (texto)

- `bbm_stores` y `bbm_visits` cuelgan de `bbm_clients.id` (**UUID**), igual que
  `bbm_incidences`, `bbm_ubiqo_captures` y `bbm_planograms` desde la 009. Toda
  lectura tenant-scoped filtra por `client_id` con `src/lib/tenant/scope.ts`.
- `bbm_client_configs.client_id` es **TEXT** y no es un UUID: la app lo valida
  con `^[a-zA-Z0-9_-]{1,64}$` (`src/lib/engine/config.ts`), o sea un slug. No
  puede guardar `bbm_clients.id`, y por eso no hay FK entre configs y clientes.
  El único puente posible es `bbm_clients.client_key` ↔ `bbm_client_configs.client_id`,
  y hoy **nadie garantiza que coincidan**: conciliarlo es trabajo aparte, igual
  que quedó anotado en `docs/tenancy-model.md` §4.
- Consecuencia práctica: para saber qué config estaba activa cuando se hizo una
  visita, se une `bbm_visits → bbm_clients.client_key → bbm_client_configs.client_id`
  (y se filtra por `status='active'` a esa fecha). No se agregó esa columna a
  `bbm_client_configs` a propósito.

## 4. El dato que falta: no hay campo de tienda en el payload

Esto es el límite del cambio y conviene tenerlo claro antes de leer reportes.

En el API de Ubiqo, `alias` es el **nombre del promotor**
(`src/lib/ubiqo/types.ts`: `alias: string; // Promoter name, e.g. "GALINDO RAMOS PATRICIA"`),
y `username` es el usuario de la cuenta (`admin.metrica`). El pipeline guarda ese
mismo `alias` en dos lugares:

- `src/lib/pipeline/planogram.ts:245` → `store_name: captura.alias || null`
- `src/app/api/planogram/webhook/route.ts:145` → `store_name: alias || null, // TODO: separate store field from Ubiqo`

O sea: hoy `bbm_incidences.store_name` es una **copia del nombre del promotor**, y
`bbm_ubiqo_captures` no tiene ninguna columna de tienda. La sucursal no existe
como dato en el payload actual.

Por eso el backfill **no** crea sucursales a partir de ese texto cuando es igual
al promotor: serían sucursales fantasma, una por promotor, y el reporte por punto
de venta saldría ordenado por persona. La condición está en la migración:

```sql
AND (i.promoter_name IS NULL
     OR lower(btrim(i.store_name)) <> lower(btrim(i.promoter_name)))
```

Qué sí queda funcionando hoy, sin ese dato:

- **Visita con fecha y auditor**: completa para todo lo existente y para todo lo
  nuevo (una visita por captura).
- **Fotos por visita**: completo.
- **Sucursal**: solo para las visitas que tengan `store_id` asignado.

Salidas, en orden de costo:

1. **Asignación manual** (ya documentada al final de la migración 011): se crea
   la sucursal y se apunta la visita. Sirve para arrancar con las sucursales que
   el cliente ya conoce.
2. **Campo de tienda en el formulario de Ubiqo**: `capturas[]` trae campos de
   texto (`idTipo=1`, `nombre`/`valor`) que hoy no se persisten. Falta confirmar
   el nombre exacto del campo contra una captura real; con eso, el ingest resuelve
   `name_key` y estampa `store_id` al crear la visita. No lo inventé aquí porque
   no hay muestra de datos a la mano.
3. **Captura en el dashboard** al revisar la incidencia: un selector de sucursal
   sobre `bbm_stores`.

## 5. Migración y backfill

La 011 es aditiva e idempotente: se puede correr dos veces y no borra ni
reordena nada. Orden de lo que hace:

1. Crea `bbm_stores` y `bbm_visits` con sus índices.
2. Agrega `visit_id` (nullable) a `bbm_ubiqo_captures` y `bbm_incidences`.
3. Backfill:
   - una visita por cada captura Ubiqo existente con cliente (`4a`);
   - una visita por cada incidencia cuyo folio no tenga fotos en
     `bbm_ubiqo_captures` (`4b`); el `ON CONFLICT` las une con las de `4a`
     cuando es la misma captura;
   - sucursales solo desde textos de tienda que no son el promotor (`4c`);
   - amarra las fotos existentes a su visita, solo donde falta (`4d`);
   - asigna sucursal a las visitas que resolvieron sucursal (`4e`).
4. Instala los triggers de alta.
5. RLS en las dos tablas nuevas, mismo patrón que la 009.

Lo que **no** hace, a propósito: no resuelve `client_id` de filas que no lo
tienen (quedan sin visita y se ven en
`SELECT count(*) FROM bbm_ubiqo_captures WHERE client_id IS NOT NULL AND visit_id IS NULL`),
no borra ni fusiona sucursales parecidas, y no toca `store_name` ni `promoter_name`
—la corrección de ese campo es otro cambio, con su propia migración.

Rollback: comentado al final del archivo (drop de triggers, funciones, columnas y
las dos tablas).

### Nota sobre la 009

La 009 tal como estaba en `main` no se puede aplicar: usa
`CREATE POLICY IF NOT EXISTS`, que **no existe en PostgreSQL** (verificado en
PG 16: `ERROR: syntax error at or near "NOT"`). Este PR la corrige con un bloque
`DO` idempotente y el mismo efecto, porque la 011 necesita `bbm_clients` para
poder probarse y aplicarse. Sin ese arreglo, la 011 no tiene dónde colgarse.

## 6. Pruebas

**Contrato del SQL y reglas de identidad** (corren en `npm test`, sin base):

```bash
npx vitest run src/lib/visits
```

Cubren: la migración no borra nada, las columnas nuevas son nullable e
idempotentes, las claves únicas son las esperadas, los triggers respetan un
`visit_id` explícito, y la normalización de nombres de sucursal es la misma que
la del índice.

**Comportamiento real contra Postgres** (backfill, triggers, tenencia,
idempotencia):

```bash
PGHOST=... PGUSER=... bash supabase/tests/run-011.sh
```

El script crea una base desechable, aplica 001→010, carga
`supabase/tests/011_fixtures_legacy.sql` (datos con la forma de hoy), aplica la
011 **dos veces** y corre `supabase/tests/011_assertions.sql`. Verifica, entre
otras cosas: no se pierden filas; una visita por captura; las dos fotos de una
captura comparten visita; la visita toma la fecha más temprana y el auditor; la
incidencia se une a la visita de su captura; no se crea sucursal con el nombre
del promotor; las filas sin cliente quedan sin visita; el trigger sella fotos
nuevas, reusa la visita del grupo, respeta un `visit_id` explícito y no crea
visitas sin cliente; la misma captura en dos clientes son dos visitas.

## 7. Fuera de alcance a propósito

- **Reportes y dashboard**: no se agregó vista, endpoint ni pantalla. El schema
  ya permite la consulta (fotos → visita → sucursal); armarla es el siguiente PR.
- **Alta de sucursales desde la app**: sin campo de tienda (§4) ni UI, no hay
  flujo de alta; por ahora es SQL del operador o el ingest cuando exista el dato.
- **Padrón de auditores**: ver §1.
- **Reparar `store_name`**: hoy contiene el nombre del promotor. Corregirlo
  cambia lo que ya muestran el dashboard y los exports, así que va aparte.
- **Conciliar `bbm_client_configs.client_id` (texto) con `bbm_clients.id`**:
  ver §3.
- **Agrupar visitas del mismo día en la misma sucursal**: una captura = una
  visita. Si el cliente necesita "la visita del día", se agrupa al consultar
  (`date_trunc('day', visited_at)`), no se fusiona al guardar.
