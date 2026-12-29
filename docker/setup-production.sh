#!/bin/bash
# Makes .env.production with a new value for each secret: bash docker/setup-production.sh <domain>
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

domain=${1:-}
file=${ENV_FILE:-.env.production}
if [[ ! $domain =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
  echo 'Usage: bash docker/setup-production.sh app.example.com' >&2
  exit 2
fi
# New secrets make the data of an old installation unreadable.
if [[ -e $file ]]; then
  echo "$file exists. The command did not change it." >&2
  exit 1
fi

part=$(mktemp "$file.XXXXXX")
trap 'rm -f "$part"' EXIT
cp docker/production.env.example "$part"
put() { sed -i "s|^$1=.*|$1=$2|" "$part"; }
put APP_DOMAIN "$domain"
put MAIL_FROM "Throughline <no-reply@$domain>"
for name in POSTGRES_PASSWORD DB_OWNER_PASSWORD DB_APP_PASSWORD DB_MARKET_PASSWORD; do
  put "$name" "$(openssl rand -hex 24)"
done
put BETTER_AUTH_SECRET "$(openssl rand -hex 32)"
put CONTACT_DATA_KEY "$(openssl rand -base64 32)"
put BACKUP_KEY "$(openssl rand -hex 32)"
put MARKET_SECRET "whsec_$(openssl rand -base64 32)"
put SEARCH_KEY "$(openssl rand -hex 32)"
put METRICS_TOKEN "$(openssl rand -hex 32)"
mkdir -p backups
mv "$part" "$file"

echo "The file $file is ready. Now do these steps:"
echo '1. Save a copy of CONTACT_DATA_KEY and BACKUP_KEY away from this server.'
echo '2. Set SMTP_URL, and the keys of the payment and SMS services.'
echo '3. Read docs/DEPLOY.md, "First start".'
