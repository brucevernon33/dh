#!/bin/bash
# Makes the role and the database of the market service (Mercur). A second run changes nothing.
set -euo pipefail

: "${DB_MARKET_PASSWORD:?DB_MARKET_PASSWORD is necessary}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v market_password="$DB_MARKET_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE dh_market LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS', :'market_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'dh_market') \gexec
SELECT 'CREATE DATABASE dh_market OWNER dh_market'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'dh_market') \gexec
REVOKE ALL ON DATABASE dh_market FROM PUBLIC;
SQL
