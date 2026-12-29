#!/bin/bash
# Tests the production setup with new passwords, on `https://localhost`. It is for CI.
# It stops if the services exist already, because it deletes its volumes at the end.
set -euo pipefail
cd "$(dirname "$0")/.."

env_file=$(mktemp)
# A CI computer can have its own program on port 443 of 127.0.0.2. Thus, the test uses 127.0.0.1 only.
cat > "$env_file.yml" <<'END'
services:
  caddy:
    ports: !override ['127.0.0.1:80:80', '127.0.0.1:443:443', '127.0.0.1:443:443/udp']
END
dhc() { docker compose -f docker-compose.production.yml -f "$env_file.yml" --env-file "$env_file" "$@"; }
if [[ -n $(docker volume ls -q --filter label=com.docker.compose.project=dh-production) ]]; then
  echo 'The production services exist on this computer. The test stops.' >&2
  exit 1
fi
# The setup command makes each secret. It must not replace a file that exists.
rm "$env_file"
ENV_FILE=$env_file bash docker/setup-production.sh localhost
if ENV_FILE=$env_file bash docker/setup-production.sh localhost 2>/dev/null; then exit 1; fi
sed -i 's|^SMTP_URL=.*|SMTP_URL=smtp://127.0.0.1:1025|; s|^LEGAL_NAME=.*|LEGAL_NAME=Test Company|' "$env_file"
finish() {
  local code=$?
  if ((code)); then
    dhc ps -a
    dhc logs --tail 60
    sudo -n ss -ltnp '( sport = :80 or sport = :443 )' || true
  fi
  dhc down --volumes --timeout 5
  rm -f "$env_file" "$env_file.states" "$env_file.yml"
}
trap finish EXIT

dhc build
dhc up -d
for _ in $(seq 60); do
  curl -kfsS https://localhost/api/health/ready 2>/dev/null && break
  sleep 3
done

echo '== The pages and the API answer'
curl -kfsS https://localhost/api/health/ready
curl -kfsS https://localhost/sign-in | grep -q '<html'
curl -kfsS https://localhost/.well-known/agent-card.json | grep -q '"JSONRPC"'
[[ $(curl -ks -o /dev/null -w '%{http_code}' https://localhost/api/v1/me) == 401 ]]

echo '== The legal page shows the settings, and is a draft without an approval'
page=$(curl -kfsS https://localhost/terms)
[[ $page == *'Test Company'* && $page == *Draft* ]]

echo '== The check of the keys finds a mail server that does not answer'
if dhc run --rm -T --no-deps api node dist/cli/check-keys.js | tee "$env_file.states"; then exit 1; fi
grep -q '^ERROR .*Email' "$env_file.states"

echo '== The server permits TLS 1.3 only'
if curl -kfsS --tls-max 1.2 https://localhost/api/health/ready 2>/dev/null; then exit 1; fi

echo '== A visitor cannot select an address for the request limits'
for i in $(seq 11); do
  state=$(curl -ks -o /dev/null -w '%{http_code}' https://localhost/api/auth/sign-in/email \
    -H 'Origin: https://localhost' -H 'Content-Type: application/json' \
    -H "X-Forwarded-For: 203.0.113.$i" -d "{\"email\":\"p$i@example.com\",\"password\":\"not-correct-$i\"}")
  echo "$state"
done | tee "$env_file.states"
[[ $(head -1 "$env_file.states") == 401 && $(tail -1 "$env_file.states") == 429 ]]

echo '== The worker and the market operate'
for service in worker market; do
  for _ in $(seq 40); do
    [[ $(docker inspect -f '{{.State.Health.Status}}' "$(dhc ps -q $service)") == healthy ]] && break
    sleep 3
  done
  [[ $(docker inspect -f '{{.State.Health.Status}}' "$(dhc ps -q $service)") == healthy ]]
done

echo '== Only Caddy has open ports'
for service in api web worker market postgres meilisearch; do
  [[ -z $(docker port "$(dhc ps -q $service)") ]]
done

echo '== A backup restores with the same data and rights'
dhc exec -T backup bash /scripts/backup.sh
file=$(dhc exec -T backup sh -c 'ls -t /backups/dh-*.dump.gpg | head -1' | tr -d '\r')
# The file is not a readable PostgreSQL dump, and a wrong key cannot open it.
[[ $(dhc exec -T backup head -c 5 "$file" | tr -d '\0') != PGDMP ]]
if dhc exec -T -e BACKUP_KEY=wrong backup bash /scripts/restore.sh "$file" dh_wrong 2>/dev/null; then
  exit 1
fi
dhc exec -T backup bash /scripts/restore.sh "$file" dh_restored
count="select (select count(*) from places), (select count(*) from country_prices),
  (select count(*) from pg_policies), (select count(*) from drizzle.__drizzle_migrations)"
query() { dhc exec -T postgres psql -U "$2" -d "$1" -Atc "$3"; }
before=$(query dh postgres "$count")
echo "$before"
[[ $before == "$(query dh_restored postgres "$count")" ]]
# The row-level security still operates for the role of the application.
[[ $(dhc exec -T postgres psql -U postgres -d dh_restored -Atc \
  "set role dh_app; select count(*) from users" | tail -1) == 0 ]]

echo '== The keys of the contact data change'
keys() { dhc run --rm -T "$@"; }
command='node node_modules/@dh/db/dist/cli/contact-key.js'
if keys migrate sh -c "$command change-data"; then
  echo 'The command must stop while the API operates.' >&2
  exit 1
fi
dhc stop api worker
keys migrate sh -c "$command change-data"
new_key=$(openssl rand -base64 32)
keys -e CONTACT_DATA_NEW_KEY="$new_key" migrate sh -c "$command change-master"
sed -i "s|^CONTACT_DATA_KEY=.*|CONTACT_DATA_KEY=$new_key|" "$env_file"
dhc up -d --wait api worker
curl -kfsS https://localhost/api/health/ready
echo 'All checks passed.'
