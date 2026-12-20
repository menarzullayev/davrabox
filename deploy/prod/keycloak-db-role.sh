#!/usr/bin/env bash
# Moves Keycloak off the cluster owner (davra_admin) onto its own role davra_keycloak, which owns only the keycloak database.
# Needed once on an existing host: the initdb script runs only on an empty data directory. Idempotent: safe to re-run.
#   ./keycloak-db-role.sh        (KEYCLOAK_DB_PASSWORD must already be set in .env)
# Run from deploy/prod on the host, BEFORE `docker compose up -d keycloak`. Never use REASSIGN OWNED here: it would also
# hand over the davra application database and shared objects.
set -euo pipefail
cd "$(dirname "$0")"
dc() { docker compose --env-file .env -f docker-compose.yml ${COMPOSE_EXTRA:-} "$@"; }

# The password is read from .env and passed to the container through the environment of `docker compose exec`,
# never on a command line; the SQL reads it with psql's \getenv.
KEYCLOAK_DB_PASSWORD="$(sed -n 's/^KEYCLOAK_DB_PASSWORD=//p' .env | tail -n 1 | tr -d '\r')"
[[ -n "$KEYCLOAK_DB_PASSWORD" ]] || { echo "KEYCLOAK_DB_PASSWORD is empty in .env, nothing changed" >&2; exit 1; }
export KEYCLOAK_DB_PASSWORD

dc exec -T -e KEYCLOAK_DB_PASSWORD postgres sh -c 'exec psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d davra' <<'SQL'
\getenv kcpw KEYCLOAK_DB_PASSWORD

-- a) the role: create once, then always set the password and the attributes
SELECT format('CREATE ROLE davra_keycloak LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', :'kcpw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'davra_keycloak') \gexec
ALTER ROLE davra_keycloak LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD :'kcpw';

-- b) the database
ALTER DATABASE keycloak OWNER TO davra_keycloak;

-- c) everything Keycloak created inside the keycloak database
\connect keycloak
ALTER SCHEMA public OWNER TO davra_keycloak;
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname, c.relkind
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'S', 'v', 'm')
    -- tables first: a sequence owned by a table column moves with its table and cannot be altered on its own
    ORDER BY c.relkind = 'S'
  LOOP
    CONTINUE WHEN r.relkind = 'S' AND EXISTS (
      SELECT 1 FROM pg_depend d WHERE d.objid = to_regclass(format('public.%I', r.relname)) AND d.classid = 'pg_class'::regclass AND d.deptype IN ('a', 'i'));
    EXECUTE format('ALTER %s public.%I OWNER TO davra_keycloak',
      CASE r.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,
      r.relname);
  END LOOP;
END $$;
SQL

echo "keycloak database role: davra_keycloak owns database keycloak (re-run is safe)"
echo "next: docker compose --env-file .env up -d keycloak"
