#!/bin/bash
# Saves each database one time, or each day with `--daily`. Keeps the files for BACKUP_DAYS days.
# BACKUP_KEY encrypts each file with AES-256 (rule 15.9). Keep it and CONTACT_DATA_KEY at a different
# place: a backup is useless without them.
set -euo pipefail
: "${BACKUP_KEY:?Set BACKUP_KEY: openssl rand -hex 32}"
GNUPGHOME=$(mktemp -d)
export GNUPGHOME

save() {
  local stamp name
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  for name in dh dh_market; do
    psql -d postgres -Atc "select 1 from pg_database where datname = '$name'" | grep -q 1 || continue
    # The final name shows that the file is complete.
    pg_dump --format=custom "$name" | gpg --batch --quiet --symmetric --cipher-algo AES256 \
      --compress-algo none --pinentry-mode loopback --passphrase-fd 3 \
      --output "/backups/$name-$stamp.part" 3<<<"$BACKUP_KEY"
    mv "/backups/$name-$stamp.part" "/backups/$name-$stamp.dump.gpg"
    echo "Saved $name-$stamp.dump.gpg"
  done
  find /backups \( -name '*.dump' -o -name '*.dump.gpg' \) -mtime "+${BACKUP_DAYS:-14}" -delete
}

save
while [[ "${1:-}" == --daily ]]; do
  sleep 86400
  save || echo 'The backup failed. The next attempt is tomorrow.' >&2
done
