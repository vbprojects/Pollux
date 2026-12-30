# Pollux for Windows x64

The Windows executable serves the PWA and forwards SSH over WebSocket on loopback. OpenSSH, tmux, Codex and the app helper run in Ubuntu on WSL2. Use a recent Windows 11 x64 installation. No Cygwin, Node, Go, Lean or separate OpenSSL installation is required to run the package.

## First use

1. If needed, install Ubuntu with `wsl --install -d Ubuntu-24.04` from an elevated PowerShell. Restart if requested. Open Ubuntu and create a regular Linux user. Check the exact distro name and version with `wsl -l -v`.
2. Extract the entire ZIP into a user-owned Windows folder. Review the unsigned scripts before using them. Run the following from a regular PowerShell in the extracted Pollux directory. If Windows marks downloaded scripts as blocked, use Properties > Unblock on the reviewed script where permitted by your policy.

```powershell
.\Pollux.ps1 -Install -Deps -EnableSSH
```

Use `-Distro Ubuntu` if that is your installed name. Omit `-EnableSSH` for an existing SSH server. Enabling Ubuntu's SSH service may expose it to the network. Omit `-Deps` if the CLI and tmux are installed. The helper is installed for the distro's default user. The setup command does not start the Windows bridge.

3. In Ubuntu run `~/.local/bin/codex login` (or `codex login` for an existing CLI). Keep Ubuntu running. Check the Linux username with `whoami` and the host fingerprint with `ssh-keygen -E sha256 -lf /etc/ssh/ssh_host_ed25519_key.pub`.
4. On Windows run `.\Pollux.ps1` and keep it open. Visit http://localhost:8791/ and use the **Linux** username and fingerprint. Register your security key and add the complete generated line to the Linux user's `~/.ssh/authorized_keys` (directory mode 700, file mode 600). When upgrading, unlock the profile and replace only the matching entry with the latest **Public key**. No need to re-enroll on the same origin. Stop the bridge with Ctrl+C.

## Port and remote access

The bridge always targets Windows 127.0.0.1. WSL localhost forwarding must reach the intended Linux sshd. Windows OpenSSH on port 22 can take precedence and does not understand the Linux forced command. Check the fingerprint against Ubuntu, never accept a mismatch. If needed, configure a distinct WSL sshd port such as 2222, verify the listener and add `-SshPort 2222` to both installation and startup commands. That option selects a destination and does not reconfigure sshd. Keep the generated from="127.0.0.1" restriction. If your WSL networking configuration presents another source address, run the full Linux package inside WSL instead.

For mobile use, forward a private HTTPS hostname to Windows 127.0.0.1:8791 including WebSocket upgrades. Run `.\Pollux.ps1 -PrivateHost desktop.example.ts.net`. Add `-Pages` only to allow the shared vbprojects.github.io origin. Trust all code published on that origin or use the bundled PWA on a dedicated private hostname. The proxy must preserve the configured Host header.

Sessions survive PWA disconnects while WSL and tmux stay alive. Windows reboot and WSL shutdown end those processes. CLI integrations see the Linux environment. Native Windows apps and services are not automatically connected. The helper and WebSocket handshake adapter are outside the Lean proofs.
