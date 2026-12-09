#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
version="$(node -p 'require("./static/manifest.json").version')"
npm_version="$(node -p 'require("./package.json").version')"
if [[ "$version" != "$npm_version" ]]; then
  printf 'Manifest version differs from package.json.\n' >&2
  exit 1
fi

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
npm run build -- "$scratch/extension"
output="${1:-artifacts}"
mkdir -p "$output"
artifact="ED-Tools-$version.zip"
(
  cd "$scratch/extension"
  zip -q -r "$scratch/$artifact" . -x '*.DS_Store'
)
mv "$scratch/$artifact" "$output/$artifact"
node - "$output/$artifact" "$artifact" <<'JS'
const {createHash} = require('node:crypto');
const {readFileSync, writeFileSync} = require('node:fs');
const [path, artifact] = process.argv.slice(2);
const checksum = createHash('sha256').update(readFileSync(path)).digest('hex');
writeFileSync(path + '.sha256', checksum + '  ' + artifact + '\n');
JS
printf 'Packaged %s and its SHA-256 file.\n' "$output/$artifact"
