#!/bin/sh
# Creates the keycloak database and the unprivileged application role used by the API.
# The API role is NOT a superuser and does NOT bypass row-level security.
# Keycloak gets its own role that owns only the keycloak database (never the cluster owner davra_admin).
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<EOSQL
CREATE ROLE davra_app LOGIN PASSWORD '${APP_DB_PASSWORD}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
GRANT CONNECT ON DATABASE davra TO davra_app;
CREATE ROLE davra_keycloak LOGIN PASSWORD '${KEYCLOAK_DB_PASSWORD}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE DATABASE keycloak OWNER davra_keycloak;
EOSQL
