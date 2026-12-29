#!/bin/bash
# Makes one archive that a server can start without the source code: bash docker/make-release.sh [folder]
# It uses the last commit only. Files that are not committed do not go into the archive.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(git rev-parse --short=12 HEAD)
out=$(realpath -m "${1:-release}")
mkdir -p "$out"
work=$(mktemp -d "$out/work.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir "$work/source" "$work/dh"
git archive HEAD | tar -x -C "$work/source"

cd "$work/source"
env_file=$work/build.env
ENV_FILE=$env_file bash docker/setup-production.sh localhost > /dev/null
# One image at a time needs less memory.
for service in postgres api worker web market; do
  docker compose -f docker-compose.production.yml --env-file "$env_file" build "$service"
done
# A folder with an inherited access list (ACL) can give images that their user cannot read.
for name in api worker web market; do
  docker run --rm --entrypoint sh "dh-$name" -c 'bad=$(find /app ! -readable -print -quit) && [ -z "$bad" ]' || {
    echo "The user of the image dh-$name cannot read all its files. Examine the ACL of the Docker folder." >&2
    exit 1
  }
done

# The server uses the finished images with this version, and does not build.
file=$work/dh/docker-compose.production.yml
sed -E "/^    build:/d; s#^(    image: dh-(api|worker|web|market))\$#\1:$version#; s#^(    image: dh-postgres):18-3.6\$#\1:$version#" \
  docker-compose.production.yml > "$file"
for name in api worker web market; do docker tag "dh-$name" "dh-$name:$version"; done
docker tag dh-postgres:18-3.6 "dh-postgres:$version"
mapfile -t images < <(docker compose -f "$file" --env-file "$env_file" config --images | sort -u)
for image in "${images[@]}"; do
  docker image inspect "$image" > /dev/null 2>&1 || docker pull --quiet "$image"
done

mkdir "$work/dh/docker"
cp -r docker/caddy docker/backup docker/production.env.example docker/setup-production.sh "$work/dh/docker/"
cp docker/deploy.sh "$work/dh/deploy.sh"
cp docs/DEPLOY.md "$work/dh/DEPLOY.md"
echo "$version" > "$work/dh/VERSION"
docker save "${images[@]}" | gzip > "$work/dh/images.tar.gz"

name=dh-$version-$(docker version --format '{{.Server.Arch}}').tar
tar -cf "$out/$name" -C "$work" dh
(cd "$out" && sha256sum "$name" > "$name.sha256")
echo "The release is ready: $out/$name"
