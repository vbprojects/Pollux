#!/usr/bin/env bash
set -euo pipefail
case $(uname -s)-$(uname -m) in
  Linux-x86_64) target=linux; digest=dd354d8f12414de3ca9c53290c70c38f4272bd6d6c9b659da24fd3438873bea1 ;;
  Linux-aarch64) target=linux_aarch64; digest=58a922df91f3ffb084639f0cacc2cf370716c520a41d26c2a4da7e22fc31078f ;;
  Darwin-arm64) target=darwin_aarch64; digest=0df6123af7fc756bd9f5688afebf700f1bf6412d997e581b27e341afb45c8a75 ;;
  Darwin-x86_64) target=darwin; digest=ec5de78c1ee5749b68de230e7181211d99ab79517b674d63f05ddeee94682b27 ;;
  *) exit 1 ;;
esac
name=lean-4.37.1-$target
cd "$RUNNER_TEMP"
curl -fsSL --retry 4 --retry-all-errors --connect-timeout 30 "https://github.com/leanprover/lean4/releases/download/v4.37.1/$name.tar.zst" -o lean.tar.zst
echo "$digest  lean.tar.zst" | shasum -a 256 -c -
zstd -dc lean.tar.zst | tar -xf -
echo "$RUNNER_TEMP/$name/bin" >> "$GITHUB_PATH"
