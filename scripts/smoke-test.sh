#!/usr/bin/env bash
# Starts an image with a local-embed beside it, and tries every main request, with a restart.
# Downloads local-embed and its model (about 138 MB) each time, unless you give the address
# of one that is already running.
# Usage: scripts/smoke-test.sh IMAGE [URL of local-embed, as the container sees it]
set -euo pipefail

name="local-search-smoke-$$"
trap 'docker logs "$name" || true; docker rm -f -v "$name" "$name-embed" >/dev/null 2>&1; docker network rm "$name" >/dev/null' EXIT
docker network create "$name" >/dev/null
if [ -z "${2:-}" ]; then
  embed=$(grep -o 'ghcr.io/vinnyvinnyvinny/local-embed:[0-9.]*' "$(dirname "$0")/../docker-compose.yml")
  docker run -d --name "$name-embed" --network "$name" --network-alias local-embed -e EMBED_AUTO_DOWNLOAD=true "$embed" >/dev/null
fi
docker run -d --name "$name" --network "$name" --memory 1g --add-host host.docker.internal:host-gateway \
  -e EMBED_URL="${2:-http://local-embed:9877}" -p 127.0.0.1::9878 "$1" >/dev/null
ready() {
  url="http://$(docker port "$name" 9878/tcp)"
  for _ in $(seq 300); do
    curl -fs "$url/health" | jq -e .model_ready >/dev/null && return
    sleep 1
  done
  return 1
}
ready
[ "$(docker exec "$name" id -u)" = 1000 ]
curl -fsS "$url/" | grep -F '<h1>Local Search Service</h1>' >/dev/null

json() { curl -fsS -X "$1" "$url$2" -H 'content-type: application/json' ${3:+-d "$3"}; }
json PUT /collections/notes/documents '{"wait": true, "documents": [
  {"id": "key", "text": "The spare key is under the blue flowerpot by the back door."},
  {"id": "bins", "text": "Bins go out on Tuesday evening, and recycling every other week."},
  {"id": "boiler", "text": "The boiler was last serviced in March by a local engineer."}]}' | jq -e .searchable >/dev/null

ask='{"query": "When do I need to put the rubbish out?"}'
json POST /collections/notes/search "$ask" | jq -e '.complete and .results[0].id == "bins"' >/dev/null
json POST /collections/notes/search '{"query": "home", "contains": ["local engineer"]}' | jq -e '[.results[].id] == ["boiler"]' >/dev/null
json POST /collections/notes/check '{"text": "The spare key is hidden under a flowerpot"}' | jq -e '.matches[0].id == "key"' >/dev/null
json GET /collections/notes/export | curl -fsS "$url/collections/copy/import" -H 'content-type: application/x-ndjson' --data-binary @- \
  | jq -e '.embeddings == "reused" and .documents == 3' >/dev/null

docker restart "$name" >/dev/null
ready
json POST /collections/copy/search "$ask" | jq -e '.results[0].id == "bins"' >/dev/null

echo "Smoke test passed: $1"
