#!/bin/bash
# Restores a backup into a NEW database: restore.sh <file> <new database>. It never replaces data.
set -euo pipefail

file=${1:?Usage: restore.sh <file> <new database>}
name=${2:?Usage: restore.sh <file> <new database>}
owner=dh_owner
[[ "$(basename "$file")" == dh_market-* ]] && owner=dh_market

createdb --owner="$owner" "$name"
pg_restore --exit-on-error --dbname="$name" "$file"
if [[ $owner == dh_owner ]]; then
  # A backup does not contain the rights of the database itself.
  psql -v ON_ERROR_STOP=1 -d "$name" -v name="$name" <<'SQL'
REVOKE ALL ON DATABASE :"name" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"name" TO dh_app;
GRANT CONNECT, CREATE ON DATABASE :"name" TO dh_owner;
SQL
fi
echo "The database $name is ready."
