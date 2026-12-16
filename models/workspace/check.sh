#!/bin/sh
# usage: check.sh [main module]
cd "$(dirname "$0")/../.." || exit 1
exec node node_modules/tsx/dist/cli.mjs models/workspace/check.ts "$@"
