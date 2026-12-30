#!/bin/sh
# Packs draw-and-guess.webhapp, which Game Hub can install. Needs `yarn setup` and
# `npm install && npm run build` in games/peerkit.
set -e
cd "$(dirname "$0")"
hc=../../resources/bins/hc
npm run build
rm -f dist.zip
(cd dist && ../../../node_modules/.bin/bestzip ../dist.zip ./*)
"$hc" dna pack happ --output happ/draw-and-guess.dna
"$hc" app pack happ --output happ/draw-and-guess.happ
"$hc" web-app pack happ --output draw-and-guess.webhapp
