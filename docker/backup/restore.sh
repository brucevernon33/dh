#!/bin/bash
# Restores a backup into a NEW database: restore.sh <file> <new database>. It never replaces data.
set -euo pipefail

file=${1:?Usage: restore.sh <file> <new database>}
name=${2:?Usage: restore.sh <file> <new database>}
owner=dh_owner
[[ "$(basename "$file")" == dh_market-* ]] && owner=dh_market

plain="$file"
if [[ "$file" == *.gpg ]]; then
  : "${BACKUP_KEY:?Set the BACKUP_KEY of the date of this file}"
  GNUPGHOME=$(mktemp -d)
  export GNUPGHOME
  plain="$GNUPGHOME/plain.dump"
  trap 'rm -rf "$GNUPGHOME"' EXIT
  # A changed file or a wrong key stops here, before the new database exists.
  gpg --batch --quiet --decrypt --pinentry-mode loopback --passphrase-fd 3 \
    --output "$plain" "$file" 3<<<"$BACKUP_KEY"
fi

createdb --owner="$owner" "$name"
pg_restore --exit-on-error --dbname="$name" "$plain"
if [[ $owner == dh_owner ]]; then
  # A backup does not contain the rights of the database itself.
  psql -v ON_ERROR_STOP=1 -d "$name" -v name="$name" <<'SQL'
REVOKE ALL ON DATABASE :"name" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"name" TO dh_app;
GRANT CONNECT, CREATE ON DATABASE :"name" TO dh_owner;
SQL
fi
echo "The database $name is ready."
