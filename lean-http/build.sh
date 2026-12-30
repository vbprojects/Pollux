#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
version=$(cut -d : -f 2 lean-toolchain | cut -c 2-)
lean --version | grep -F "version $version," || { echo "Expected Lean $version" >&2; exit 1; }
out=$(mktemp -d .build.XXXXXXXX)
trap 'rm -rf "$out"' EXIT
lean -c "$out/Server.c" Server.lean
includes=(-isystem "$(lean --print-prefix)/include")
if [[ $(uname -s) == Darwin ]]; then
  openssl=$(brew --prefix openssl@3)
  includes+=(-isystem "$openssl/include")
  libs=("$openssl/lib/libcrypto.dylib")
else
  # libcrypto uses the host glibc, which can be newer than the Lean sysroot.
  libs=(-Wl,--allow-shlib-undefined "$(cc -print-file-name=libcrypto.so)")
fi
cc -Wall -Wextra -Werror -O2 "${includes[@]}" -c handshake.c -o "$out/handshake.o"
leanc -O2 -o "$out/relay-http" "$out/Server.c" "$out/handshake.o" "${libs[@]}"
LD_BIND_NOW=1 python3 test.py "$out/relay-http"
mv "$out/Server.c" Server.c
mv "$out/relay-http" relay-http
