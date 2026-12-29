#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
lean --version | grep -F "version $(cut -d : -f 2 lean-toolchain | cut -c 2-),"
mkdir -p .build
lean -o .build/Machine.olean -c .build/Machine.c Machine.lean
prefix=$(lean --print-prefix)
"$prefix/bin/clang" -O3 --target=wasm32 -ffreestanding -I"$prefix/include" -isystem "$prefix/include/clang" -DNDEBUG -c .build/Machine.c -o .build/Machine.o
"$prefix/bin/ld.lld" -flavor wasm --no-entry --strip-all $(sed -n 's/^@\[export \(relay_[a-z]*\)\].*/--export=\1/p' Machine.lean) .build/Machine.o -o .build/machine.wasm
ls -l .build/machine.wasm
LEAN_PATH=.build lean -o .build/View.olean View.lean
LEAN_PATH=.build lean --run Generate.lean
node check.mjs
