#!/bin/bash
# Saves each database one time, or each day with `--daily`. Keeps the files for BACKUP_DAYS days.
# Copy /backups to a different place. Keep CONTACT_DATA_KEY separately: a backup is useless without it.
set -euo pipefail

save() {
  local stamp name
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  for name in dh dh_market; do
    psql -d postgres -Atc "select 1 from pg_database where datname = '$name'" | grep -q 1 || continue
    # The final name shows that the file is complete.
    pg_dump --format=custom --file="/backups/$name-$stamp.part" "$name"
    mv "/backups/$name-$stamp.part" "/backups/$name-$stamp.dump"
    echo "Saved $name-$stamp.dump"
  done
  find /backups -name '*.dump' -mtime "+${BACKUP_DAYS:-14}" -delete
}

save
while [[ "${1:-}" == --daily ]]; do
  sleep 86400
  save || echo 'The backup failed. The next attempt is tomorrow.' >&2
done
