#!/usr/bin/env bash
# Checks that every file that names this project's version agrees.
# Usage: scripts/check-version.sh VERSION
set -euo pipefail
cd "$(dirname "$0")/.."
version="$1"
test "$(jq -r .version package.json)" = "$version" || { echo "package.json has another version"; exit 1; }
grep -qF "image: ghcr.io/vinnyvinnyvinny/local-search:$version" docker-compose.yml || { echo "docker-compose.yml has another version"; exit 1; }
grep -qF "/v$version/docker-compose.yml" README.md || { echo "The README's download link has another version"; exit 1; }
grep -qxF "## $version" CHANGELOG.md || { echo "CHANGELOG.md has no entry for $version"; exit 1; }
