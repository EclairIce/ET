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
mkdir -p artifacts
artifact="Eclair-Tools-$version.zip"
(
  cd "$scratch/extension"
  zip -q -r "$scratch/$artifact" . -x '*.DS_Store'
)
mv "$scratch/$artifact" "artifacts/$artifact"
node - "$artifact" <<'JS'
const {createHash} = require('node:crypto');
const {readFileSync, writeFileSync} = require('node:fs');
const artifact = process.argv[2];
const checksum = createHash('sha256').update(readFileSync('artifacts/' + artifact)).digest('hex');
writeFileSync('artifacts/' + artifact + '.sha256', checksum + '  ' + artifact + '\n');
JS
printf 'Packaged artifacts/%s and its SHA-256 file.\n' "$artifact"
