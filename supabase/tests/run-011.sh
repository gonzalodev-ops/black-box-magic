#!/usr/bin/env bash
# ============================================================================
# run-011.sh — prueba la migración 011 contra un Postgres real y desechable.
#
# Crea una base temporal, aplica 001→010, carga fixtures con la forma legacy
# (011_fixtures_legacy.sql), aplica 011 dos veces (idempotencia) y corre las
# aserciones (011_assertions.sql).
#
# Uso (con un Postgres al que puedas conectarte):
#   PGHOST=... PGUSER=... bash supabase/tests/run-011.sh
#   # o
#   BBM_TEST_PG_URL='postgresql://user:pass@host:5432/postgres' bash supabase/tests/run-011.sh
#
# La base se crea y se borra: no apuntes esto a producción.
# ============================================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DB="${BBM_TEST_DB:-bbm_test_011}"

if [[ -n "${BBM_TEST_PG_URL:-}" ]]; then
  # psql acepta la URL como argumento de conexión; se separa la base destino.
  ADMIN_URL="${BBM_TEST_PG_URL}"
  PSQL_ADMIN=(psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q)
  PSQL_DB=(psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q -d "$DB")
else
  PSQL_ADMIN=(psql -v ON_ERROR_STOP=1 -q)
  PSQL_DB=(psql -v ON_ERROR_STOP=1 -q -d "$DB")
fi

echo "== Base temporal: $DB"
"${PSQL_ADMIN[@]}" -c "DROP DATABASE IF EXISTS $DB" >/dev/null
"${PSQL_ADMIN[@]}" -c "CREATE DATABASE $DB" >/dev/null

echo "== Migraciones 001 → 010"
for f in $(ls "$REPO_ROOT"/supabase/migrations/*.sql | sort); do
  name="$(basename "$f")"
  case "$name" in
    011_*) break ;;
  esac
  printf '   %-55s' "$name"
  "${PSQL_DB[@]}" -f "$f" && echo OK
done

echo "== Fixtures con la forma legacy"
"${PSQL_DB[@]}" -f "$REPO_ROOT/supabase/tests/011_fixtures_legacy.sql" >/dev/null
echo "   cargadas"

echo "== Migración 011 (dos veces: idempotencia)"
"${PSQL_DB[@]}" -f "$REPO_ROOT/supabase/migrations/011_create_bbm_stores_and_visits.sql" >/dev/null
"${PSQL_DB[@]}" -f "$REPO_ROOT/supabase/migrations/011_create_bbm_stores_and_visits.sql" >/dev/null
echo "   aplicada 2x"

echo "== Aserciones"
"${PSQL_DB[@]}" -f "$REPO_ROOT/supabase/tests/011_assertions.sql"

echo "== Limpieza"
"${PSQL_ADMIN[@]}" -c "DROP DATABASE IF EXISTS $DB" >/dev/null
echo "== OK"
