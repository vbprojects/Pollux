#!/bin/bash
# Cygwin sshd ForceCommand. Never evaluate SSH_ORIGINAL_COMMAND.
set -euo pipefail
dir=$HOME/.pollux
mapfile -t paths < "$dir/paths"
export USERPROFILE=${paths[0]} LOCALAPPDATA=${paths[1]} SYSTEMROOT=${paths[2]}
export PATH="/usr/bin:/bin:$dir/bin:$(cygpath -u "$SYSTEMROOT")/System32:/cygdrive/c/Program Files/Tailscale"
if [[ -n ${paths[3]} ]]; then
  codex=$(cygpath -u "${paths[3]}")
  export PATH="$PATH:${codex%/*}"
fi
# ForceCommand replaces the per-key guard. Check sshd's authenticated
# public key against its installed classification before serving any channel.
"$dir/bin/pollux-apps.exe" check-ssh-key "$(cygpath -w "$dir/authorized_keys")" < "${SSH_USER_AUTH:?Reinstall the updated Pollux Cygwin host}"
case ${SSH_ORIGINAL_COMMAND:-} in
  'tmux new-session -A -s relay')
    exec tmux new-session -A -s relay
    ;;
  relay-apps)
    # Use pipes between Cygwin SSH sockets and native Windows standard handles.
    export POLLUX_CYGWIN=1
    cat | "$dir/bin/pollux-apps.exe" | cat
    ;;
  relay-codex)
    [[ -x ${codex:-} ]] || { echo 'Install native codex.exe and rerun setup.' >&2; exit 1; }
    sock="$LOCALAPPDATA\Pollux\rpc\relay.sock"
    server=(tmux -L relay-codex -f /dev/null)
    "${server[@]}" new-session -d -s host "$codex" app-server --listen "unix://$sock" 2>/dev/null ||
      "${server[@]}" has-session -t host
    for i in {1..100}; do
      [[ -e $(cygpath -u "$sock") ]] && break
      sleep .1
    done
    cat | "$codex" app-server proxy --sock "$sock" | cat
    ;;
  *) exit 1 ;;
esac
