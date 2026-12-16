#!/bin/sh
# usage: run.sh <invariant> [samples] [steps] [seed] [main module]
cd "$(dirname "$0")/../.."
npx quint run models/workspace/concurrency.qnt --main="${5:-blind}" --step "${6:-step}" --invariant "$1" --max-samples "${2:-300}" --max-steps "${3:-60}" --seed "${4:-1}" 2>&1 | grep -v DEBUG
