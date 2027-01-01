# Pollux for Windows x64

Extract the entire ZIP to a user-owned Windows folder. Open regular PowerShell there. The scripts and executables are unsigned. Review the scripts before use and unblock the reviewed files in Properties if your policy allows. Keep the folder intact. Both modes use the native Windows bridge and the same browser PWA.

## SSH credential policy

The default is `hardware-only`. Use `.\pollux-apps.exe auth-policy show` in the compatibility package for Cygwin or `bash setup.sh --auth-policy show` inside WSL. Replace `show` with `device-bound` to also allow non-backup-eligible platform credentials, or `synced` to include iCloud passkeys. Reinstall the Cygwin setup to update its sshd configuration and session script. Cygwin checks the key reported by sshd against the enrollment label in the installed authorized key line. Keep the complete line. Only authorize credentials you trust.

## Windows with Cygwin (no WSL)

Windows runs the bridge, Codex and the app helper. Cygwin supplies OpenSSH, Bash and tmux. No VM, Windows OpenSSH service, Node or administrator privileges are required. Use a regular Windows account with a simple Cygwin username and a local NTFS profile.

```powershell
.\Pollux.ps1 -Native -Install -Deps
```

This installs a per-user Cygwin under `%LOCALAPPDATA%\Pollux\cygwin64` and downloads a pinned native Codex CLI if no codex.exe is available. If the Cygwin installer has changed, verification will fail closed. As an alternative, install Cygwin x64 yourself with openssh and tmux, then use the following with your own paths.

```powershell
.\Pollux.ps1 -Native -Install -CygwinRoot C:\cygwin64 -CodexExe C:\Tools\codex.exe
```

Use the same `-CygwinRoot` at startup if you chose a custom location. Use a recent native codex.exe with app-server proxy support. A .cmd shim cannot serve as the executable. Run the Codex login command printed by setup. Save the printed Cygwin username, ED25519 fingerprint and authorized_keys location.

```powershell
.\Pollux.ps1 -Native
```

1. Keep the PowerShell window open and visit http://localhost:8791/. Use the **Cygwin username and fingerprint** printed by setup. If moving from WSL, verify and update the host pin.
2. Register your Titan or unlock the existing profile on the same origin. Copy your complete **Public key** line into the printed authorized_keys file, one key per line, UTF-8 without BOM. Keep the file private. The native backend uses the Cygwin account's `~/.pollux/authorized_keys`, separate from Windows OpenSSH and WSL.
3. Connect and touch the key. Shell opens Cygwin Bash. In Codex chat use Windows project paths such as `C:\work\project`. Shell uses Cygwin paths such as `/cygdrive/c/work/project`.

The private SSH daemon listens only on 127.0.0.1 port 2222 by default. Choose another free port with `-SshPort`. It accepts security keys for the installing user, disables SSH forwarding and dispatches fixed requests. Shell and code execution still grant that Windows user's permissions. No firewall changes are needed. Closing the PWA leaves sessions running while the desktop is awake. Reboot or signing out can end them. Rerun installation from a new ZIP to update the helper, retaining the host identity and authorized keys.

## Ubuntu on WSL2 (optional)

1. If needed, install Ubuntu with `wsl --install -d Ubuntu-24.04` from an elevated PowerShell. Restart if requested. Open Ubuntu and create a regular Linux user. Check the exact distro name and version with `wsl -l -v`.
2. Extract the entire ZIP into a user-owned Windows folder. Review the unsigned scripts before using them. Run the following from a regular PowerShell in the extracted Pollux directory. If Windows marks downloaded scripts as blocked, use Properties > Unblock on the reviewed script where permitted by your policy.

```powershell
.\Pollux.ps1 -Install -Deps -EnableSSH
```

Use `-Distro Ubuntu` if that is your installed name. Omit `-EnableSSH` for an existing SSH server. Enabling Ubuntu's SSH service may expose it to the network. Omit `-Deps` if the CLI and tmux are installed. The helper is installed for the distro's default user. The setup command does not start the Windows bridge.

3. In Ubuntu run `~/.local/bin/codex login` (or `codex login` for an existing CLI). Keep Ubuntu running. Check the Linux username with `whoami` and the host fingerprint with `ssh-keygen -E sha256 -lf /etc/ssh/ssh_host_ed25519_key.pub`.
4. On Windows run `.\Pollux.ps1` and keep it open. Visit http://localhost:8791/ and use the **Linux** username and fingerprint. Register your security key and add the complete generated line to the Linux user's `~/.ssh/authorized_keys` (directory mode 700, file mode 600). When upgrading, unlock the profile and replace only the matching entry with the latest **Public key**. No need to re-enroll on the same origin. Stop the bridge with Ctrl+C.

## WSL port selection

The bridge always targets Windows 127.0.0.1. WSL localhost forwarding must reach the intended Linux sshd. Windows OpenSSH on port 22 can take precedence and does not understand the Linux forced command. Check the fingerprint against Ubuntu, never accept a mismatch. If needed, configure a distinct WSL sshd port such as 2222, verify the listener and add `-SshPort 2222` to both installation and startup commands. That option selects a destination and does not reconfigure sshd. Keep the generated from="127.0.0.1" restriction. If your WSL networking configuration presents another source address, run the full Linux package inside WSL instead.

## Mobile access for either mode

For mobile use, forward a private HTTPS hostname to Windows 127.0.0.1:8791 including WebSocket upgrades. Run `.\Pollux.ps1 -Native -PrivateHost desktop.example.ts.net` (omit `-Native` for WSL). Add `-Pages` only to allow the shared vbprojects.github.io origin. Trust all code published on that origin or use the bundled PWA on a dedicated private hostname. The proxy must preserve the configured Host header.

In WSL mode, sessions survive PWA disconnects while WSL and tmux stay alive. Windows reboot and WSL shutdown end those processes. CLI integrations see the Linux environment. Native Windows apps and services are not automatically connected. The helper and WebSocket handshake adapter are outside the Lean proofs.
