#!/usr/bin/env bash
set -euo pipefail
work=$(mktemp -d)
pid=
cleanup() {
  if [[ -n $pid ]]; then kill "$pid" || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
export HOME="$work/test user"
mkdir -p "$HOME/.ssh"
echo preserve > "$HOME/.ssh/authorized_keys"
if bash setup.sh --host bad/path; then exit 1; fi
if bash setup.sh --ssh-port 8791; then exit 1; fi
if bash setup.sh --pages; then exit 1; fi
# Model a standalone download and reject corruption before touching the launcher.
mkdir -p "$HOME/.local/bin" "$work/standalone"
cp setup.sh "$work/standalone/"
cp "$PACKAGE.tar.gz" "$work/"
cat > "$HOME/.local/bin/curl" <<'FETCH'
#!/bin/bash
set -eu
while [[ $1 != https://* ]]; do shift; done
cp "$DOWNLOADS/${1##*/}" "$3"
FETCH
chmod +x "$HOME/.local/bin/curl"
printf '%064d  %s.tar.gz\n' 0 "$PACKAGE" > "$work/SHA256SUMS"
if DOWNLOADS=$work bash "$work/standalone/setup.sh"; then exit 1; fi
[[ ! -e "$HOME/.local/bin/pollux" ]]
shasum -a 256 "$PACKAGE.tar.gz" > "$work/SHA256SUMS"
DOWNLOADS=$work bash "$work/standalone/setup.sh"
rm "$HOME/.local/bin/curl"
tar -xzf "$PACKAGE.tar.gz" -C "$work"
setup=$work/pollux/setup.sh
bash "$setup" --host desktop.example.org --pages --ssh-port 2222
bash "$setup"
[[ $(cat "$HOME/.ssh/authorized_keys") == preserve ]]
[[ $(cat "$HOME/.local/share/pollux/connection") == $'desktop.example.org\nvbprojects.github.io\n2222' ]]
if [[ $(uname -sm) == "Linux x86_64" ]]; then
  bash "$setup" --apps-only --ssh-port 2223
  [[ $(cat "$HOME/.local/share/pollux/connection") == $'desktop.example.org\nvbprojects.github.io\n2222' ]]
  [[ $(cat "$HOME/.ssh/authorized_keys") == preserve ]]
fi
bash "$setup" --local --ssh-port 22
cd "$HOME"
echo '{"action":"notes.read"}' | "$HOME/.local/bin/pollux-apps" | grep -F '"revision"'
"$HOME/.local/bin/pollux" &
pid=$!
for n in {1..50}; do
  kill -0 "$pid"
  if curl -fsS http://127.0.0.1:8791/health > response; then break; fi
  sleep .1
done
grep -F '"status":"ok"' response
curl -fsS http://127.0.0.1:8791/ | cmp - "$work/pollux/public/index.html"
