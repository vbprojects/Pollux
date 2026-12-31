#!/usr/bin/env bash
# Collect only the expected artifacts. Check build hashes before combining them.
set -euo pipefail
mkdir release
for target in linux-{x86_64,arm64} windows-x86_64; do
  package="pollux-$target"
  files=("$package.tar.gz")
  if [[ $target == windows-* ]]; then
    files=("$package.zip" pollux-windows-native-x86_64.zip)
  fi
  (
    cd "dist/$package"
    tr -d '\r' < SHA256SUMS | sort > expected
    sha256sum "${files[@]}" | sort | diff -u expected -
    cp "${files[@]}" ../../release/
  )
done
cp dist/pollux-provenance/pollux-windows-native-x86_64.zip.jsonl setup.sh release/
(cd release && sha256sum pollux-* setup.sh > SHA256SUMS && sha256sum -c SHA256SUMS)
