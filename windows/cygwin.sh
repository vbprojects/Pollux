#!/bin/bash
# Run from the extracted package with the selected Cygwin installation.
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin
export HOME=$(getent passwd "$(id -u)" | cut -d: -f6)
[[ -n $HOME ]]
dir=$HOME/.pollux
user=$(id -un)
[[ $user =~ ^[a-zA-Z0-9_.+-]+$ ]] || { echo 'Use a simple Cygwin account name without spaces.' >&2; exit 1; }
case ${1:-} in
install)
  [[ -x /usr/sbin/sshd && -x /bin/tmux && -x /bin/ssh-keygen ]] || { echo 'Install Cygwin openssh and tmux.' >&2; exit 1; }
  [[ -d /var/empty ]] || mkdir -m 755 /var/empty
  mkdir -p "$dir/bin"
  chmod 700 "$dir"
  if [[ ! -f $dir/host ]]; then
    ssh-keygen -q -t ed25519 -N '' -f "$dir/host"
  fi
  touch "$dir/authorized_keys"
  chmod 600 "$dir/authorized_keys" "$dir/host"
  install -m 700 pollux-apps.exe "$dir/bin/pollux-apps.exe"
  install -m 700 session.sh "$dir/session.sh"
  # Save only specific Windows paths. The SSH daemon resets its environment.
  printf '%s\n' "$USERPROFILE" "$LOCALAPPDATA" "${SYSTEMROOT:-${SystemRoot:-C:\Windows}}" "${POLLUX_CODEX:-}" > "$dir/paths"
  cat > "$dir/sshd_config" <<CONFIG
AddressFamily inet
ListenAddress 127.0.0.1
HostKey "$dir/host"
PidFile "$dir/sshd.pid"
AuthorizedKeysFile .pollux/authorized_keys
AllowUsers $user
AuthenticationMethods publickey
ExposeAuthInfo yes
PubkeyAcceptedAlgorithms sk-ecdsa-sha2-nistp256@openssh.com,webauthn-sk-ecdsa-sha2-nistp256@openssh.com
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitUserRC no
DisableForwarding yes
ForceCommand /bin/bash .pollux/session.sh
CONFIG
  /usr/sbin/sshd -t -f "$dir/sshd_config"
  echo "Pollux username: $user"
  ssh-keygen -lf "$dir/host.pub"
  echo "Authorized keys: $(cygpath -w "$dir/authorized_keys")"
  ;;
start)
  exec /usr/sbin/sshd -D -e -p "$2" -f "$dir/sshd_config"
  ;;
*) exit 2 ;;
esac
