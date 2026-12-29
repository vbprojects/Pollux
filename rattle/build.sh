#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Only install a binary after both the proof checks and live tests succeed.
candidate=$(mktemp rattle/.candidate.XXXXXXXX)
trap 'rm -f "$candidate"' EXIT
rattle-run --proved --threads 3 --name relay --build-only -o "$candidate" rattle
chmod 755 "$candidate"
python3 rattle/test.py "$candidate"
mv "$candidate" rattle/relay-http
