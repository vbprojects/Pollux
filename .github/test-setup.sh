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
tar -xzf "$PACKAGE.tar.gz" -C "$work"
setup=$work/pollux/setup.sh
bash "$setup" --host desktop.example.org --pages --ssh-port 2222
bash "$setup"
[[ $(cat "$HOME/.ssh/authorized_keys") == preserve ]]
[[ $(cat "$HOME/.local/share/pollux/connection") == $'desktop.example.org\nvbprojects.github.io\n2222' ]]
bash "$setup" --local --ssh-port 22
cd "$HOME"
"$HOME/.local/bin/pollux" &
pid=$!
for n in {1..50}; do
  kill -0 "$pid"
  if curl -fsS http://127.0.0.1:8791/health > response; then break; fi
  sleep .1
done
grep -F '"status":"ok"' response
curl -fsS http://127.0.0.1:8791/ | cmp - "$work/pollux/public/index.html"
