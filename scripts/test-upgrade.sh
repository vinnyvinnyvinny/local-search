#!/usr/bin/env bash
# Stores data with every earlier release, then opens it with IMAGE. Everything the old release
# answered must still be in the new one's answers, which may add to it or put results in another
# order. Nothing may need embedding again. It also imports each old release's exported file. The
# releases are the ones in CHANGELOG.md.
# Downloads local-embed and its model (about 138 MB) each time, unless you give the address of one
# that is already running.
# Usage: scripts/test-upgrade.sh IMAGE [URL of local-embed, as the container sees it]
set -euo pipefail
cd "$(dirname "$0")/.."

new="$1"
published=ghcr.io/vinnyvinnyvinny/local-search
current=$(jq -r .version package.json)
name="local-search-upgrade-$$"
work=$(mktemp -d)
trap 'code=$?; [ $code = 0 ] || docker logs "$name" || true; docker rm -f -v "$name" "$name-embed" >/dev/null 2>&1; docker volume rm -f "$name" >/dev/null; docker network rm "$name" >/dev/null; rm -r "$work"; exit $code' EXIT
docker network create "$name" >/dev/null
if [ -z "${2:-}" ]; then
  embed=$(grep -o 'ghcr.io/vinnyvinnyvinny/local-embed:[0-9.]*' docker-compose.yml)
  docker run -d --name "$name-embed" --network "$name" --network-alias local-embed -e EMBED_AUTO_DOWNLOAD=true "$embed" >/dev/null
fi

start() {
  docker run -d --name "$name" --network "$name" -v "$name:/data" --add-host host.docker.internal:host-gateway \
    -e EMBED_URL="${embed_url}" -p 127.0.0.1::9878 "$1" >/dev/null
  url="http://$(docker port "$name" 9878/tcp)"
  for _ in $(seq 300); do
    curl -fs "$url/health" | jq -e .model_ready >/dev/null && return
    sleep 1
  done
  return 1
}
embed_url="${2:-http://local-embed:9877}"
# Stopped as Docker Compose does it, so that everything is saved.
stop() { docker stop -t 30 "$name" >/dev/null && docker rm "$name" >/dev/null; }
json() { curl -fsS -X "$1" "$url$2" -H 'content-type: application/json' ${3:+-d "$3"}; echo; }

store() {
  json PUT /collections/notes '{"chunk_size": 200, "chunk_overlap": 20}'
  json PUT /collections/notes/documents '{"wait": true, "documents": [
    {"id": "key", "text": "The spare key is under the blue flowerpot by the back door.", "labels": {"area": "home", "tags": ["outside"]}},
    {"id": "bins & boxes/1", "text": "Bins go out on Tuesday evening, and recycling every other week.", "labels": {"area": "home", "year": 2026, "done": false}},
    {"id": "zoë", "text": "Zoë serviced the boiler in March. She replaced the pump, checked the pressure, and left a note about the valve in the hall cupboard. The next service is due in a year. Her number is on the fridge, and the invoice, number 87-AX2, is in the blue folder on the top shelf of the study."}]}' |
    jq -e .searchable
}
# One answer on each line, always in the same order.
ask() {
  json GET /collections
  json GET /collections/notes
  json POST /collections/notes/search '{"query": "When do I need to put the rubbish out?"}'
  json POST /collections/notes/search '{"query": "Where is the key?", "filter": {"area": "home", "tags": ["outside", "inside"]}, "limit": 1}'
  json POST /collections/notes/search '{"query": "boiler", "ids": ["zoë"]}'
  json POST /collections/notes/check '{"text": "the SPARE key is under the blue flowerpot by the back door."}'
  curl -fsS "$url/collections/notes/export" | jq -c 'del(.exported_at)'
}
# Each old answer must be inside the new one. "contains" allows part of a text, so ids are compared too.
same() {
  jq -n --slurpfile old "$work/old" --slurpfile new "$1" '
    def ids: [.. | objects | .id? // empty] | sort;
    ($old | length) == ($new | length) and all(range($old | length); . as $i | ($new[$i] | contains($old[$i])) and ($new[$i] | ids) == ($old[$i] | ids))' | grep -qx true ||
    { echo "Different after the upgrade:"; diff <(jq -c . "$work/old") <(jq -c . "$1") | cut -c1-600 || true; exit 1; }
}

tested=0
for version in $(sed -n 's/^## \([0-9.]*\)$/\1/p' CHANGELOG.md); do
  if ! docker pull -q "$published:$version" >/dev/null 2>"$work/pull"; then
    [ "$version" = "$current" ] && continue # Not published yet.
    cat "$work/pull"; exit 1
  fi
  start "$published:$version"
  store >/dev/null
  ask >"$work/old"
  # 0.5 changed what these two say, on purpose.
  case "$version" in 0.[1-4].*) jq -c 'del(.complete?, .more?)' "$work/old" >"$work/kept" && mv "$work/kept" "$work/old" ;; esac
  curl -fsS "$url/collections/notes/export" -o "$work/export"
  stop

  start "$new"
  curl -fsS "$url/health" | jq -e '.waiting == 0' >/dev/null || { echo "Data from $version is being embedded again"; exit 1; }
  ask >"$work/new"
  same "$work/new"
  # Searching by exact words needs an index that data from before 0.2 doesn't have.
  json POST /collections/notes/search '{"query": "invoice", "contains": ["87-AX2"]}' | jq -e '[.results[].id] == ["zoë"]' >/dev/null
  json PUT /collections/notes/documents '{"wait": true, "documents": [{"id": "key", "text": "The key has moved."}]}' | jq -e .searchable >/dev/null

  # The old release's file, over the changed collection.
  curl -fsS "$url/collections/notes/import?mode=replace" -H 'content-type: application/x-ndjson' --data-binary @"$work/export" |
    jq -e '.embeddings == "reused" and .waiting == 0' >/dev/null
  ask >"$work/imported"
  same "$work/imported"
  stop
  docker volume rm "$name" >/dev/null
  echo "Opens everything from $version"
  tested=$((tested + 1))
done
[ "$tested" -gt 0 ]
echo "Upgrade test passed: $new"
