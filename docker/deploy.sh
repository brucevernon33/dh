#!/bin/bash
# Starts or updates the application from a release archive.
# First time: bash deploy.sh <domain>. Then set SMTP_URL and run: bash deploy.sh
set -euo pipefail
cd "$(dirname "$0")"

dhc() { docker compose -f docker-compose.production.yml --env-file .env.production "$@"; }
docker compose version > /dev/null

if [[ ! -e .env.production ]]; then
  bash docker/setup-production.sh "${1:-}"
  echo 'Set SMTP_URL and MAIL_FROM in .env.production. Then run: bash deploy.sh'
  exit 0
fi
if grep -q '^SMTP_URL=.*smtp\.example\.com' .env.production; then
  echo 'SMTP_URL in .env.production is still the example. Set it first.' >&2
  exit 1
fi

echo '== Load the images'
docker load --quiet --input images.tar.gz
echo '== Test the keys'
if ! dhc run --rm -T --no-deps api node dist/cli/check-keys.js; then
  echo 'Correct each ERROR in .env.production. Then run: bash deploy.sh' >&2
  exit 1
fi
if [[ -n $(dhc ps -q backup) ]]; then
  echo '== Save the databases before the update'
  dhc exec -T backup bash /scripts/backup.sh
fi
echo '== Start the application'
dhc up -d --wait --wait-timeout 600
echo "The application operates at https://$(sed -n 's/^APP_DOMAIN=//p' .env.production)"
echo 'For the first superadmin, sign up. Then read "First start" in DEPLOY.md.'
