#!/usr/bin/env bash
# Collects the landing page's public files (what git tracks in landing/, without its README) into a folder ready to
# upload, with the Worker's config beside it. Publishes nothing. Usage: scripts/landing-site.sh <empty-folder>
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:?usage: scripts/landing-site.sh <empty-folder>}"
mkdir -p "$OUT"
[ -z "$(ls -A "$OUT")" ] || { echo "refusing: $OUT is not empty"; exit 1; }
mkdir "$OUT/site"
git ls-files landing | grep -v '^landing/README.md$' | while read -r f; do
  p="${f#landing/}"
  mkdir -p "$OUT/site/$(dirname "$p")"
  cp "$f" "$OUT/site/$p"
done
cat > "$OUT/wrangler.jsonc" <<'JSON'
{
  "name": "tebbdesk-landing",
  "account_id": "7e2f2bd3071e081909566e223ed521e2",
  "compatibility_date": "2026-12-01",
  "workers_dev": false,
  "preview_urls": false,
  "assets": { "directory": "./site" }
}
JSON
echo "$(find "$OUT/site" -type f | wc -l | tr -d ' ') files in $OUT/site"
