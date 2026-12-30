#!/bin/bash
# Isolated CI account, freshly provisioned by the Windows job.
set -euo pipefail
export PATH=/usr/bin:/bin
export HOME=$(getent passwd "$(id -u)" | cut -d: -f6)
[[ -n $HOME ]]
cd "$HOME/.pollux"
[[ ! -s authorized_keys ]]
work=$(mktemp -d)
trap 'kill "${pid:-}" 2>/dev/null || true; rm -rf "$work"' EXIT
ssh-keygen -q -t ed25519 -N '' -f "$work/client"
# A disposable test key in a separate file. Keep production SK restrictions intact.
echo "from=\"127.0.0.1\",restrict,pty,command=\"false\" $(cat "$work/client.pub")" > "$work/keys"
echo "127.0.0.1 $(cat host.pub)" > "$work/hosts"
/usr/sbin/sshd -D -e -p 22442 -f "$PWD/sshd_config" -o PubkeyAcceptedAlgorithms=ssh-ed25519 -o AuthorizedKeysFile="$work/keys" &
pid=$!
sleep 2
remote=(ssh -F /dev/null -i "$work/client" -p 22442 -o BatchMode=yes -o UserKnownHostsFile="$work/hosts" -o StrictHostKeyChecking=yes -o CheckHostIP=no -o HostKeyAlias=127.0.0.1 127.0.0.1)
"${remote[@]}" relay-apps <<<'{"action":"notes.read"}' | grep -F '"revision"'
tmux new-session -d -s relay
"${remote[@]}" relay-apps <<<'{"action":"tmux.list"}' | grep -F '"Active":true'
if "${remote[@]}" unknown; then exit 1; fi
tmux kill-server
