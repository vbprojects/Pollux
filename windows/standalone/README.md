# Pollux for Windows 11 x64

Extract the entire folder to a private directory. Use regular PowerShell as the Windows user who will own the sessions. Review the unsigned files before running them. No administrator access, Cygwin, WSL or OpenSSH service is required.

1. Run `.\Pollux.ps1 -Install -Deps`. Omit `-Deps` to skip the optional native Codex download. You can supply `-CodexExe C:\Tools\codex.exe` during setup. Sign in with the printed Codex login command.
2. Run `.\Pollux.ps1` and leave it running. Open http://localhost:8791/. Enter the printed Windows username and SHA256 fingerprint.
3. Register a USB security key or unlock your existing profile on this origin. Copy the entire **Public key** line into the printed file under `%LOCALAPPDATA%\Pollux\Windows\authorized_keys`, one per line, UTF-8 without BOM. Keep the directory private. A new host requires its own verified fingerprint and key file.
4. Connect and touch the key. Use **Terminals** for PowerShell windows and **Codex** for chat. Use Windows project paths. Type `exit` to close a shell. The most recent terminal attachment controls the desktop. Up to twelve windows survive browser disconnects with up to 256 KiB of recent output each. Replaying output may not reconstruct every interactive program's screen. Stop the host with Ctrl+C. Host restarts, sign-out or reboot can end sessions.

The bridge listens on Windows loopback port 8791. Its private SSH server uses loopback port 2222 (override with `-SshPort`). This is a Pollux-specific SSH server. It uses an SSH keyboard-interactive WebAuthn assertion, checks the configured origin and reads only the public key from Pollux key lines. It does not run authorized_keys commands. A registered key grants full user privileges. Remove that line and restart the host to revoke active access. Never run as administrator.

For phones, proxy a private HTTPS hostname with WebSocket support to 127.0.0.1:8791, preserving Host. Use `.\Pollux.ps1 -PrivateHost desktop.example.ts.net`. Only add `-Pages` if you trust all code on the shared vbprojects.github.io origin. A different origin requires its own WebAuthn registration.
