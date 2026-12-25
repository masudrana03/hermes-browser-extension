#!/usr/bin/env bash
# Build the fork and put it where Chrome loads it. The extension reloads itself.
set -euo pipefail
cd "$(dirname "$0")/.."
home="${HERMES_HOME:-$HOME/.hermes}"
live="$home/tools/hermes-browser-extension"
stamp="$home/masud-extension-deployed.sha256"
snapshot() { (cd "$live" && find . -type f ! -name trusted-domains.json -print0 | LC_ALL=C sort -z | xargs -0 sha256sum); }

# The live folder has no git. Never overwrite an edit made there.
if [[ -f "$stamp" ]] && ! diff <(snapshot) "$stamp"; then
  echo "The live folder was edited outside the fork. Port the change first." >&2
  exit 1
fi

rm -rf dist
node scripts/build.mjs
git checkout -q extension/lib/hermes-context-registry-data.mjs
# Chrome rejects the Firefox/Opera key with a warning.
node -e 'const fs=require("fs");const f="dist/manifest.json";const m=JSON.parse(fs.readFileSync(f));delete m.sidebar_action;fs.writeFileSync(f,JSON.stringify(m,null,2)+"\n")'

mkdir -p "$live"
rsync -a --checksum --delete --exclude=/build-info.json --exclude=/trusted-domains.json dist/ "$live"/
node scripts/masud-trust.mjs sync >/dev/null
# Last, because a change here is what triggers the reload.
cp dist/build-info.json "$live"/build-info.json
snapshot > "$stamp"
echo "Deployed $(git rev-parse --short HEAD) to $live"
