# Pollux for Windows 11 x64

Extract the entire folder to a private directory. Use regular PowerShell as the Windows user who will own the sessions. Review the unsigned files before running them. No administrator access, Cygwin, WSL or OpenSSH service is required.

1. Run `.\Pollux.ps1 -Install -Deps`. Omit `-Deps` to skip the optional native Codex download. You can supply `-CodexExe C:\Tools\codex.exe` during setup. Sign in with the printed Codex login command.
2. Run `.\Pollux.ps1` and leave it running. Open http://localhost:8791/. Pair using one of the options below.
3. Register a USB security key or unlock your existing profile on this origin. Copy the entire **Public key** line into the printed file under `%LOCALAPPDATA%\Pollux\Windows\authorized_keys`, one per line, UTF-8 without BOM. Keep the directory private. A new host requires its own verified fingerprint and key file.
4. Connect and touch the key. Use **Terminals** for PowerShell windows and **Codex** for chat. Use Windows project paths. Type `exit` to close a shell. The most recent terminal attachment controls the desktop. Up to twelve windows survive browser disconnects with up to 256 KiB of recent output each. Replaying output may not reconstruct every interactive program's screen. Stop the host with Ctrl+C. Host restarts, sign-out or reboot can end sessions.

The bridge listens on Windows loopback port 8791. Its private SSH server uses loopback port 2222 (override with `-SshPort`). This is a Pollux-specific SSH server. It uses an SSH keyboard-interactive WebAuthn assertion, checks the configured origin and reads only the public key from Pollux key lines. It does not run authorized_keys commands. A registered key grants full user privileges. Remove that line and restart the host to revoke active access. Never run as administrator.

For phones, proxy a private HTTPS hostname with WebSocket support to 127.0.0.1:8791, preserving Host. Use `.\Pollux.ps1 -PrivateHost desktop.example.ts.net`. Only add `-Pages` if you trust all code on the shared vbprojects.github.io origin. A different origin requires its own WebAuthn registration.

## Pair a desktop

* **QR code** — After installation, run `.\Pollux.ps1 -Pair` in the standalone Windows folder or `bash setup.sh --pair` on Ubuntu or macOS. For a phone, specify the private hostname you configured, for example `.\Pollux.ps1 -Pair -PrivateHost desktop.example.ts.net` or `bash setup.sh --pair --host desktop.example.ts.net`. A localhost code only works on the desktop. Choose **Pair with QR code** to scan or import the PNG. Review the hostname, username and ED25519 fingerprint. These are the only fields in the code. Only use a code from your trusted desktop.
* **Trust on first use** — Enter your username and choose **Discover**, or leave the fingerprint blank when connecting. Check the displayed fingerprint against the desktop before accepting. An attacker on the first connection could present their own key.
* **Manual** — Paste the complete `SHA256:…` fingerprint from the desktop.

Registration and SSH authorization are still required. Choose **Encrypt & save** to remember the pin with your device passkey. Otherwise it lasts only in this tab. A mismatch blocks sign-in before the Titan prompt. If you intentionally changed the desktop key, disconnect, verify the new key locally, choose **Settings → Replace fingerprint**, pair again and save. Settings also provides profile controls and terminal text size.
