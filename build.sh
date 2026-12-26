#!/bin/sh
# Rebuild js/dhun.js after changing the source files. Needs Node. Everything else works without a build step.
cd "$(dirname "$0")" && npx --yes esbuild js/main.js --bundle --format=esm --minify --charset=utf8 --target=chrome80,firefox78,safari14.1,edge80 --supported:import-meta=true --supported:dynamic-import=true --external:*/vendor/wam-host.js --outfile=js/dhun.js
