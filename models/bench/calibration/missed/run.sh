#!/bin/sh
set -eu
exec node --import tsx bench-checks/probe.mjs
