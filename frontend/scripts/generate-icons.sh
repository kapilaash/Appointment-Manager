#!/bin/sh
# Regenerate the PNG app icons from public/icon.svg in the Playwright Linux image.
set -eu
cd "$(dirname "$0")/.."
version="$(node -p "require('./package-lock.json').packages['node_modules/@playwright/test'].version")"
workdir="$(pwd -W 2>/dev/null || pwd)"
MSYS_NO_PATHCONV=1 docker run --rm \
  -v "${workdir}:/work" \
  -v chess-academy-visual-node-modules:/work/node_modules \
  -w /work \
  "mcr.microsoft.com/playwright:v${version}-noble" \
  sh -c 'hash="$(sha256sum package-lock.json | cut -d " " -f 1)";
         if [ "$(cat node_modules/.lock-hash 2>/dev/null)" != "$hash" ]; then
           npm ci --no-audit --no-fund && echo "$hash" > node_modules/.lock-hash;
         fi;
         node scripts/generate-icons.mjs'
