#!/bin/sh
# Packs realtime-game.webhapp. It reuses the example DNA, so it needs
# `yarn build:example-applet` and `yarn build:libs` first.
set -e
cd "$(dirname "$0")"
bins=../../../../node_modules/.bin
"$bins/tsc" --noEmit -p .
"$bins/vite" build
rm -f dist.zip
(cd dist && "../$bins/bestzip" ../dist.zip ./*)
../../../../resources/bins/hc web-app pack .
