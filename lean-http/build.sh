#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
version=$(cut -d : -f 2 lean-toolchain | cut -c 2-)
lean --version | grep -F "version $version," || { echo "Expected Lean $version" >&2; exit 1; }
out=$(mktemp -d .build.XXXXXXXX)
trap 'rm -rf "$out"' EXIT
lean -c "$out/Server.c" Server.lean
cc -Wall -Wextra -Werror -O2 -isystem "$(lean --print-prefix)/include" -c handshake.c -o "$out/handshake.o"
# libcrypto uses the host glibc, which can be newer than the Lean sysroot.
leanc -Wl,--allow-shlib-undefined -O2 -o "$out/relay-http" "$out/Server.c" "$out/handshake.o" "$(cc -print-file-name=libcrypto.so)"
LD_BIND_NOW=1 python3 test.py "$out/relay-http"
mv "$out/Server.c" Server.c
mv "$out/relay-http" relay-http
