#!/bin/sh
# Packs peerkit-test-game.webhapp. It reuses the DNA of the example applet, so
# it needs example/workdir/example-applet.happ, resources/bins/hc and `yarn build:libs`.
set -e
cd "$(dirname "$0")"
rm -rf dist dist.zip
mkdir dist
cp index.html dist/
../node_modules/.bin/esbuild src/main.ts --bundle --minify --format=esm --target=es2022 \
  --outfile=dist/main.js
(cd dist && ../../../../node_modules/.bin/bestzip ../dist.zip ./*)
../../../resources/bins/hc web-app pack .
