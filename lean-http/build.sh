#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
version=$(cut -d : -f 2 lean-toolchain | cut -c 2-)
lean --version | grep -F "version $version," || { echo "Expected Lean $version" >&2; exit 1; }
out=$(mktemp -d .build.XXXXXXXX)
trap 'rm -rf "$out"' EXIT
lean -c "$out/Server.c" Server.lean
leanc -O2 -o "$out/relay-http" "$out/Server.c"
python3 test.py "$out/relay-http"
mv "$out/Server.c" Server.c
mv "$out/relay-http" relay-http
