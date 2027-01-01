#!/usr/bin/env bash
# Pollux native host. Compatible with the Bash 3.2 shipped by macOS.
set -euo pipefail
umask 077
die() { printf 'Pollux: %s\n' "$*" >&2; exit 1; }
warn() { printf 'Note: %s\n' "$*" >&2; }
usage() {
  cat <<'HELP'
Usage: bash setup.sh [--deps] [--enable-ssh] [--start] [connection options]
       bash setup.sh --check
       bash setup.sh --auth-policy show|hardware-only|device-bound|synced

  --auth-policy  Read or set the installed host SSH credential policy. Default hardware-only.
  --apps-only    Install the bundled WSL app helper for a Windows bridge
  --deps         Install tmux, Neovim, runtime dependencies and Codex CLI
                 with apt + a pinned CLI on Ubuntu or Homebrew on macOS.
  --enable-ssh   Install and start OpenSSH server on Ubuntu. This can expose
                 SSH to the network. On macOS enable Remote Login in Settings.
  --host NAME    Private HTTPS reverse proxy DNS name, without scheme or port
  --pages        Accept the GitHub Pages origin (requires --host NAME)
  --local        Reset to local-only mode at http://localhost:8791/
  --ssh-port N   Local OpenSSH port (default 22). Does not reconfigure sshd.
  --start        Start the installed bridge in the foreground
  --pair         Display a QR image for the installed desktop
  --check        Report readiness without downloading or modifying anything
  --help         Show this help

Existing connection settings are kept unless explicitly changed.
HELP
}
base=$HOME/.local/share/pollux
bin=$HOME/.local/bin
src=$(cd "$(dirname "$0")" && pwd)
pair=0 apps_only=0 deps=0 enable=0 start=0 check=0 pages=0 mode=keep
host= ui= port=22
if [[ -f "$base/connection" ]]; then
  { IFS= read -r host && IFS= read -r ui && IFS= read -r port; } < "$base/connection" || die "Invalid $base/connection"
fi
if [[ ${1:-} == --auth-policy ]]; then
  [[ $# == 2 ]] || die "Run --auth-policy separately with show, hardware-only, device-bound or synced"
  [[ -x $bin/pollux-apps ]] || die "Install the latest Pollux helper first"
  exec "$bin/pollux-apps" auth-policy "$2"
fi
while (($#)); do
  case $1 in
    --help|-h) usage; exit ;;
    --apps-only) apps_only=1 ;;
    --deps) deps=1 ;;
    --enable-ssh) enable=1 ;;
    --pair) pair=1 ;;
    --check) check=1 ;;
    --start) start=1 ;;
    --pages) pages=1 ;;
    --host) [[ $# -gt 1 && -n $2 && $mode == keep ]] || die "Supply one --host NAME or --local"; mode=remote; host=$2; ui=; shift ;;
    --local) [[ $mode == keep ]] || die "Conflicting connection options"; mode=local; host=; ui= ;;
    --ssh-port) [[ $# -gt 1 ]] || die "Missing SSH port"; port=$2; shift ;;
    *) die "Unknown argument $1 (see --help)" ;;
  esac
  shift
done
if ((pages)); then
  [[ -n $host ]] || die "--pages requires a private --host NAME"
  ui=vbprojects.github.io
fi
[[ $port =~ ^[1-9][0-9]{0,4}$ ]] && ((port <= 65535 && port != 8791)) || die "Invalid SSH port"
if [[ -n $host ]]; then
  [[ ${#host} -le 253 && $host =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ && ! $host =~ ^[0-9.]+$ ]] || die "Expected a lowercase DNS hostname"
fi
[[ -z $ui || ( $ui == vbprojects.github.io && -n $host ) ]] || die "Invalid UI hostname"
case $(uname -s) in
  Darwin) os=macos; export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH" ;;
  Linux) os=linux ;;
  *) die "Use Ubuntu or macOS" ;;
esac
case $(uname -m) in
  arm64|aarch64) arch=arm64 ;;
  x86_64) arch=x86_64 ;;
  *) die "Unsupported CPU" ;;
esac
export PATH="$bin:$PATH"
if [[ $os == macos && $(sysctl -in sysctl.proc_translated 2>/dev/null || true) == 1 ]]; then
  die "Run from a native Apple Silicon terminal outside Rosetta."
fi
target=$os-$arch
printf 'Pollux host • %s • %s\n' "$target" "$(id -un)"
editor=$base/nvim-0.11.5/bin/nvim
has_editor() {
  local exe=nvim
  if [[ -x $editor ]]; then exe=$editor; fi
  "$exe" --version 2>/dev/null | awk 'NR==1 {split($2, v, "."); sub(/^v/, "", v[1]); ok=(v[1]+0>0 || v[2]+0>=10)} END {exit !ok}'
}
diagnose() {
  local missing=0 fp
  if [[ -x $bin/pollux-apps ]]; then "$bin/pollux-apps" auth-policy show || missing=1; fi
  if has_editor; then echo "Neovim 0.10+ available"; else warn "Missing Neovim 0.10+. Run setup with --deps for the editor."; fi
  if command -v tmux >/dev/null; then tmux -V; else warn "Missing tmux. Run setup with --deps."; missing=1; fi
  if command -v codex >/dev/null && codex app-server proxy --help >/dev/null 2>&1; then
    codex --version
    codex login status >/dev/null 2>&1 || warn "Run codex login as $(id -un) before using chat."
  else
    warn "Install a recent Codex CLI with app-server proxy support."; missing=1
  fi
  if ! ssh -Q key 2>/dev/null | grep -Fx 'sk-ecdsa-sha2-nistp256@openssh.com' >/dev/null; then
    warn "Check OpenSSH support for ECDSA-SK keys."; missing=1
  fi
  if ! ssh-keyscan -T 3 -p "$port" -t ed25519 127.0.0.1 >/dev/null 2>&1; then
    missing=1
    if [[ $os == macos ]]; then
      warn "Enable Remote Login for your user in System Settings > General > Sharing."
    else
      warn "No ED25519 SSH service on 127.0.0.1:$port. Check sshd or use --enable-ssh."
    fi
  fi
  if fp=$(ssh-keygen -E sha256 -lf /etc/ssh/ssh_host_ed25519_key.pub 2>/dev/null); then
    printf 'Local host fingerprint: %s\n' "$fp"
  else
    warn "Verify the ED25519 fingerprint on the desktop before enrolling."
  fi
  return "$missing"
}
if ((pair)); then
  ((deps + enable + start + check + apps_only == 0)) || die "Run --pair separately after installing Pollux"
  [[ -x $bin/pollux-apps ]] || die "Install the latest Pollux package first"
  fp=$(ssh-keygen -E sha256 -lf /etc/ssh/ssh_host_ed25519_key.pub | awk '{print $2}') || die "Cannot read the local SSH host key"
  image=$("$bin/pollux-apps" pair "${host:-localhost}" "$(id -un)" "$fp" "${ui:-${host:-localhost}}" "$HOME/.ssh/authorized_keys")
  printf 'Public pairing image: %s\n' "$image"
  if [[ $os == macos ]]; then open "$image"
  elif [[ -n ${DISPLAY:-}${WAYLAND_DISPLAY:-} ]] && command -v xdg-open >/dev/null; then xdg-open "$image"; fi
  exit
fi
if ((check)); then
  (( deps + enable + start == 0 )) || die "--check cannot install or start services"
  diagnose
  exit
fi
download=0
if [[ ! -x $src/lean-http/pollux-apps || ! -x $src/lean-http/relay-http || ! -f $src/public/ssh.wasm ]]; then download=1; fi
if [[ $os == macos && $download == 1 ]]; then
  die "macOS builds are paused. Build the current PWA, pollux-apps and relay-http from source before running setup.sh."
fi
((EUID != 0)) || die "Run as the desktop user, without sudo. The installer asks for sudo when necessary."
if ((enable)) && [[ $os == macos ]]; then die "Use macOS System Settings > General > Sharing > Remote Login."; fi
if [[ -e $bin/pollux-apps || -L $bin/pollux-apps ]]; then
  [[ -L $bin/pollux-apps && $(readlink "$bin/pollux-apps") == "$base"/host.*/lean-http/pollux-apps ]] || die "Will not overwrite $bin/pollux-apps"
fi
if ((apps_only)); then
  [[ $os == linux && $arch == x86_64 && -f $src/lean-http/pollux-apps ]] || die "Expected the Windows package on x64 Ubuntu"
  [[ $mode == keep && $pages == 0 && $start == 0 ]] || die "Configure the Windows bridge with Pollux.ps1"
elif [[ -e $bin/pollux || -L $bin/pollux ]]; then
  [[ -f $bin/pollux && ! -L $bin/pollux ]] && grep -qx '# Pollux managed launcher' "$bin/pollux" || die "Will not overwrite $bin/pollux"
fi
tmp=$(mktemp -d "${TMPDIR:-/tmp}/pollux.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
fetch() { curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --retry 3 "$1" -o "$2"; }
verify() {
  local sum
  [[ $1 =~ ^[0-9a-f]{64}$ ]] || die "Missing or invalid SHA-256 digest"
  if [[ $os == macos ]]; then sum=$(shasum -a 256 "$2"); else sum=$(sha256sum "$2"); fi
  [[ ${sum%% *} == "$1" ]] || die "Checksum mismatch for $2"
}
mkdir -p "$bin" "$base"
if [[ $os == linux ]] && ((deps || enable)); then
  sudo apt-get update
  if ((deps)); then
    sudo apt-get install -y ca-certificates curl openssh-client tmux openssl
    if ! has_editor; then
      hash=b2f91117be5b5ea39edd7297156dc2a4a8df4add6c95a90809a8df19e7ab6f52
      if [[ $arch == arm64 ]]; then hash=ea4f9a31b11cc1477ff014aebb7b207684e7280f94ffa97abdab6cacd9b98519; fi
      [[ ! -e $base/nvim-0.11.5 && ! -L $base/nvim-0.11.5 ]] || die "Review existing $base/nvim-0.11.5"
      fetch "https://github.com/neovim/neovim/releases/download/v0.11.5/nvim-linux-$arch.tar.gz" "$tmp/nvim.tar.gz"
      verify "$hash" "$tmp/nvim.tar.gz"
      tar -xzf "$tmp/nvim.tar.gz" -C "$tmp"
      mv "$tmp/nvim-linux-$arch" "$base/nvim-0.11.5"
      has_editor || die "Unable to start Neovim"
    fi
    if ! command -v codex >/dev/null; then
      if [[ $arch == arm64 ]]; then
        cpu=aarch64; hash=4ed8e88d543f90fb5d695303f739f3ec50a515cf1d8cf04f6c24e3d5c9b7409c
      else
        cpu=x86_64; hash=5e71d014a798f154f0bf569f7b3b580b6506ddc3981fadbe8c7947c9bb8ea008
      fi
      cli=codex-$cpu-unknown-linux-musl
      [[ ! -e $bin/codex && ! -L $bin/codex ]] || die "Will not overwrite $bin/codex"
      fetch "https://github.com/openai/codex/releases/download/rust-v0.180.0/$cli.tar.gz" "$tmp/cli.tar.gz"
      verify "$hash" "$tmp/cli.tar.gz"
      tar -xzf "$tmp/cli.tar.gz" -C "$tmp" "$cli"
      install -m 755 "$tmp/$cli" "$bin/codex"
    fi
  fi
  if ((enable)); then
    sudo apt-get install -y openssh-server
    if [[ -d /run/systemd/system ]]; then sudo systemctl enable --now ssh; else sudo service ssh start; fi
  fi
elif [[ $os == macos ]] && ((deps)); then
  command -v brew >/dev/null || die "Install Homebrew from https://brew.sh first."
  for pkg in openssl@3 tmux; do brew list --versions "$pkg" >/dev/null || brew install "$pkg"; done
  has_editor || brew install neovim
  command -v codex >/dev/null || brew install --cask codex
fi
install_helper() {
  release=$(mktemp -d "$base/host.XXXXXXXX")
  mkdir "$release/lean-http"
  install -m 700 "$src/lean-http/pollux-apps" "$release/lean-http/pollux-apps"
  ln -sfn "$release/lean-http/pollux-apps" "$bin/pollux-apps"
}
if ((apps_only)); then
  install_helper
  diagnose || warn "Resolve the checks above before connecting."
  echo "WSL helper installed. Use this user's authorized_keys and start Pollux.ps1 on Windows."
  exit
fi
if ((download)); then
  url=https://github.com/vbprojects/Pollux/releases/latest/download
  archive=pollux-$target.tar.gz
  fetch "$url/SHA256SUMS" "$tmp/sums"
  fetch "$url/$archive" "$tmp/package"
  verify "$(awk -v file="$archive" '$2==file {print $1}' "$tmp/sums")" "$tmp/package"
  tar -xzf "$tmp/package" -C "$tmp"
  src=$tmp/pollux
fi
[[ -x $src/lean-http/pollux-apps && -x $src/lean-http/relay-http && -f $src/public/app.js && -f $src/public/ssh.wasm ]] || die "Incomplete package"
if [[ $os == macos ]]; then
  otool -L "$src/lean-http/relay-http" | awk '/libcrypto/ {print $1}' | while IFS= read -r lib; do
    [[ -f $lib ]] || die "Missing $lib. Install Homebrew openssl@3."
  done
else
  ldd "$src/lean-http/relay-http" > "$tmp/libraries"
  if grep -q 'not found' "$tmp/libraries"; then cat "$tmp/libraries"; die "Install OpenSSL 3 with --deps"; fi
fi
install_helper
install -m 700 "$src/lean-http/relay-http" "$release/lean-http/relay-http"
cp -R "$src/public" "$src/policy.json" "$src/THIRD_PARTY.txt" "$release/"
for file in LICENSE LICENSES; do
  if [[ -f "$src/lean-http/$file" ]]; then cp "$src/lean-http/$file" "$release/lean-http/"; fi
done
printf '%s\n%s\n%s\n' "$host" "$ui" "$port" > "$release/settings"
mv "$release/settings" "$base/connection"
launcher=$(mktemp "$bin/.pollux.XXXXXXXX")
cat >"$launcher" <<'LAUNCH'
#!/bin/bash
# Pollux managed launcher
set -eu
base=$HOME/.local/share/pollux
unset RELAY_HOST RELAY_UI_HOST
{ IFS= read -r host; IFS= read -r ui; IFS= read -r SSH_PORT; } < "$base/connection"
export SSH_PORT
if [ -n "$host" ]; then export RELAY_HOST="$host"; fi
if [ -n "$ui" ]; then export RELAY_UI_HOST="$ui"; fi
LAUNCH
printf 'cd "$base/%s"\nexec ./lean-http/relay-http\n' "${release##*/}" >> "$launcher"
chmod 700 "$launcher"
mv "$launcher" "$bin/pollux"
diagnose || warn "Installed. Resolve the checks above before connecting."
printf 'Run: %s/pollux\n' "$bin"
if [[ -n $ui ]]; then echo "Open https://vbprojects.github.io/Pollux/ and enter $host"
elif [[ -n $host ]]; then echo "Open https://$host/"
else echo 'Open http://localhost:8791/'; fi
if [[ -n $host ]]; then echo "Forward https://$host privately to 127.0.0.1:8791 with WebSocket support."; fi
echo "For upgrades, replace your existing Pollux authorized_keys line using Public key after unlocking."
echo "For new installs, register the Titan, then add only your own generated public key line to ~/.ssh/authorized_keys."
if ((start)); then rm -rf "$tmp"; trap - EXIT; exec "$bin/pollux"; fi
