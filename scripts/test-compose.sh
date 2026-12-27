#!/usr/bin/env bash
# Tests docker-compose.yml with an image: that it brings a local-embed with it, and that it
# can use one that is already running instead. Downloads local-embed's model (about 138 MB).
# Usage: scripts/test-compose.sh IMAGE
set -euo pipefail
cd "$(dirname "$0")/.."

id="local-search-test-$$"
files=$(mktemp -d)
cat > "$files/test.yml" <<YAML
name: $id
services:
  local-search: { image: "$1", pull_policy: never }
networks:
  default: { name: $id }
YAML
export PORT=19878
compose() { docker compose --env-file /dev/null -f docker-compose.yml -f "$files/test.yml" "$@"; }
trap 'code=$?; [ $code = 0 ] || compose logs --tail 20; docker rm -f -v "$id-embed" >/dev/null 2>&1; compose down -v -t 5 >/dev/null 2>&1; rm -r "$files"; exit $code' EXIT

echo "== By default, local-embed comes with it"
[ "$(compose config --format json | jq -r '.services."local-search".environment.EMBED_URL')" = http://local-embed:9877 ]
compose up -d --wait
[ "$(compose ps --services | sort | xargs)" = "local-embed local-search" ]
compose down -v -t 5

echo "== With EMBED_URL and EMBED_COPIES=0, it uses one that is already running, each with a key"
export EMBED_URL=http://my-embed:9877 EMBED_COPIES=0 API_KEY=search-key EMBED_API_KEY=embed-key
compose up -d --wait
[ "$(compose ps --services | xargs)" = local-search ]
curl -fsS "http://localhost:$PORT/health" | jq -e '.model_ready == false' >/dev/null # Not there yet.
image=$(grep -o 'ghcr.io/vinnyvinnyvinny/local-embed:[0-9.]*' docker-compose.yml)
docker run -d --name "$id-embed" --network "$id" --network-alias my-embed -e ALLOWED_HOSTS=my-embed -e API_KEY=embed-key -e EMBED_AUTO_DOWNLOAD=true "$image" >/dev/null
for _ in $(seq 300); do
  curl -fsS "http://localhost:$PORT/health" | jq -e .model_ready >/dev/null && break
  sleep 1
done
curl -fsS -X PUT "http://localhost:$PORT/collections/notes/documents" -H 'content-type: application/json' -H 'authorization: Bearer search-key' \
  -d '{"wait": true, "documents": [{"id": "a", "text": "Hello"}]}' | jq -e .searchable >/dev/null
[ "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/collections")" = 401 ]

echo "Compose test passed: $1"
