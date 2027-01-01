# Pollux for Windows 11 x64

Extract the entire folder to a private directory. Use regular PowerShell as the Windows user who will own the sessions. Review the unsigned files before running them. No administrator access, Cygwin, WSL or OpenSSH service is required.

1. Run `.\Pollux.ps1 -Install -Deps`. Omit `-Deps` to skip the optional Neovim and Codex downloads. Pollux uses psmux on PATH or installs a checksum-verified psmux 3.4.0 on setup or first startup after upgrading. Portable tools live under `%LOCALAPPDATA%\Pollux`, outside versioned releases. You can supply `-CodexExe C:\Tools\codex.exe` during setup. Sign in with the printed Codex login command.
2. Run `.\Pollux.ps1` and leave it running. Scan the startup QR with your phone camera and check the desktop address before opening it.
3. Choose **Set up Titan** once. For a previously authorized Titan, choose **Use existing Titan** and skip copying the key. For initial setup, copy the entire **Public key** line into the printed file under `%LOCALAPPDATA%\Pollux\Windows\authorized_keys`, one per line, UTF-8 without BOM. Keep the directory private. A new host requires its own verified fingerprint and key file.
4. Connect and touch the key. Use **Terminals** for PowerShell windows and **Codex** for chat. Use Windows project paths. Type `exit` to close a shell. psmux owns the shared `relay` session. Stop Pollux with Ctrl+C and restart it as the same Windows user to reattach. All clients share the active window. Save and exit any shells from older versions before upgrading to psmux for the first time.

The bridge listens on Windows loopback port 8791. Its private SSH server uses loopback port 2222 (override with `-SshPort`). This is a Pollux-specific SSH server. It uses an SSH keyboard-interactive WebAuthn assertion, checks the configured origin and reads the public key, restrictions and optional credential ID from Pollux key lines. It does not run authorized_keys commands. A registered key grants full user privileges. Remove that line and restart the host to revoke active access. Never run as administrator.

For phones, proxy a private HTTPS hostname with WebSocket support to 127.0.0.1:8791, preserving Host. Use `.\Pollux.ps1 -PrivateHost desktop.example.ts.net`. Only add `-Pages` if you trust all code on the shared vbprojects.github.io origin. A different origin requires its own WebAuthn registration.

## Neovim over SSH

Use the current PWA and host helper together. Existing keys that support `relay-apps` work unchanged. Install Neovim 0.10+ with `bash setup.sh --deps` or `.\Pollux.ps1 -Install -Deps`. Restart Pollux after installation.

1. Sign in and open **Desktop apps → Neovim**. Choose **Files** to browse from the host home folder. Enter a file path to open or create a file. A trailing separator opens a folder. Large folders show up to 500 entries.
2. Tap to place the cursor, swipe vertically to scroll, or hold and drag to select. Use **Insert** to type, **Esc** to return to normal mode and **Save** to write. Saving an unnamed buffer opens a file picker. The keyboard icon shows or dismisses the mobile keyboard.
3. Scroll the upper toolbar sideways for search, commands, undo, redo, yank, put, buffer controls and clipboard paste. **Ctrl** modifies the next letter. Hardware keyboards support Vim keys and Ctrl/Cmd+S. Clipboard paste requires browser permission.
4. Reopen **Neovim** after a disconnect, reload or Pollux server restart to resume the same buffers. Use `:qa` to quit after saving. Choose **Retry** to start a new session.

Shell and Neovim run separately under tmux on Ubuntu and macOS or psmux on native Windows. All clients signed in to the same desktop account share the editor and can see and change unsaved work. Stopping Pollux or revoking a key leaves the programs running. Save regularly. Unsaved state lives in memory and can be lost on logout, reboot, process failure or a multiplexer shutdown.

Pollux starts headless Neovim in a detached `pollux-nvim` session. The helper connects through a private Unix socket or a local Windows named pipe and carries MessagePack RPC over SSH. The browser draws Neovim's external line grid. Neovim opens no TCP listener. User plugins, swap files and persistent command history are disabled. File access and Vim commands run with the desktop user's privileges. The file picker is not a sandbox.

## Automatic updates

Versions through v0.3.0 need one manual upgrade. Stop Pollux, extract the new native ZIP into a private folder, and keep launching its `Pollux.ps1`. If you moved the installation, recreate any sign-in shortcut with `-EnableFunnelStartup`. Use the same Windows account. The host identity, authorized keys, PIN and Codex configuration live outside the package.

Automatic updates are enabled by default. The launcher checks the latest stable GitHub release on startup. While running, the host checks hourly and stages any newer version for the next restart. Automatic checks never restart a live session. Reload the desktop PWA after restarting the host. The launcher and verifier in the original installation remain the bootstrap for future versions.

After SSH sign-in, open **Desktop apps → Updates** and select **Check for updates**. If a release is available, choose **Stage update**. The host keeps working after you disconnect. Reopen Updates to see the result. Manual checks and staging work even when automatic checks are disabled. A staged release waits for the next restart.

**Restart and apply** is available on native Windows hosts running v0.4.2 or later. Confirm the staged version to restart Pollux with its existing settings. This disconnects all clients. PowerShell and Neovim sessions created by psmux stay running. Save your work first. Wait for startup, reload the PWA, sign in again and check the running version in Updates. Windows stays running. A failed startup triggers the usual rollback attempt.

Funnel restarts require the same fixed PIN that was configured when Pollux started. A temporary code would rotate and leave the new code on the desktop. If needed, configure the PIN and restart locally once. Hosts running v0.4.0 or v0.4.1 need one ordinary restart to activate this feature.

- `.\Pollux.ps1 -CheckForUpdates` checks availability without installing.
- `.\Pollux.ps1 -UpdateNow` downloads and verifies a newer release. Restart Pollux to activate it.
- `.\Pollux.ps1 -DisableAutoUpdate` stops scheduled checks. A previously staged update still applies at restart. Use `-EnableAutoUpdate` to resume.

Pollux verifies the GitHub asset digest, the GitHub Actions attestation against the Pollux publishing workflow on main and the version inside the signed ZIP. It downloads a SHA-256 pinned GitHub CLI verifier when staging an update. No GitHub login or system installation is required. Individual executables do not have Authenticode signatures. Protect the installation folder and `%LOCALAPPDATA%\Pollux\Windows\updates` from other users.

The launcher keeps the current version if checking or verification fails. If a new host fails before reporting startup, it tries the previous version and skips the failed version on future checks. This covers startup failures, not failures after startup. A failed version can be retried by installing the verified release manually.

## Reusable Funnel PIN

Run `.\Pollux.ps1 -SetFunnelPin` in an interactive PowerShell window. Enter and confirm 10 to 32 random digits. Choose a distinct PIN, never your Titan or Windows PIN. Restart Pollux with `-Funnel` to activate it. The same PIN will work at subsequent sign-ins and restarts. `.\Pollux.ps1 -ClearFunnelPin` restores random startup codes on the next launch. Setting a PIN does not enable public access.

The PIN replaces only the outer Funnel access code. It is stored as a salted PBKDF2 verifier protected by your Windows account using DPAPI. Pollux never prints the fixed PIN or puts it in the QR code. Every restart invalidates existing access cookies. The desktop fingerprint and SSH credential still protect SSH. Temporary codes are the default and limit the lifetime of a leaked code.

## Windows startup and Tailscale

The standalone launcher checks the local Tailscale client for its active `.ts.net` hostname. If found, open the printed HTTPS URL from a device on your tailnet. If you have not configured HTTPS forwarding yet, review your tailnet access rules and run `tailscale serve --bg http://127.0.0.1:8791` in another console. Pollux does not change your Tailscale configuration. Scan the startup QR with your phone camera to open the desktop PWA. Check the hostname before opening the link.

Without an active name, Pollux uses http://localhost:8791/ on the desktop. Use `.\Pollux.ps1 -Local` to force this mode or `-PrivateHost desktop.example.ts.net` to select a hostname. Each site has separate WebAuthn credentials and storage. Add `-NoQR` to skip the startup image or `-QrFileOnly` to print its temporary PNG path without opening a viewer.

## Optional public access on standalone Windows

Use this mode only if you need access from devices outside your tailnet. It makes a login page reachable from the public internet. Run as your regular user in a private, stable installation folder. Install an up-to-date Tailscale client, sign in, and make sure your tailnet permits Funnel.

1. Check `tailscale serve status` and `tailscale funnel status`. Pollux requires an empty Serve configuration. Resolve any existing routes yourself before continuing. Never point Funnel directly at port 8791.
2. Run `.\Pollux.ps1 -Funnel` for one session. Follow any Tailscale approval instructions. Wait for Tailscale to confirm the public HTTPS URL. Ctrl+C stops the session.
3. Open the desktop's own HTTPS URL, enter the 16-character console code or your configured Funnel PIN, and pair or unlock as usual. The QR only contains public details. The access code is separate from the Titan key and the encrypted profile. Restarting Pollux rotates temporary codes and invalidates all access cookies. Reload the home page to enter the new code. The GitHub Pages client cannot be used in this mode.
4. To start automatically at Windows sign-in, run `.\Pollux.ps1 -EnableFunnelStartup` once. This adds a shortcut for the current user. It launches the console at sign-in and waits for Tailscale. It does not run before sign-in or change execution policy. Disable before moving the installation.
5. Run `.\Pollux.ps1 -DisableFunnelStartup` to remove the shortcut and stop a sign-in instance, including its desktop sessions. Stop a manually launched instance separately with Ctrl+C. Check `tailscale funnel status` afterward. Plain `.\Pollux.ps1` does not start Funnel.

Funnel runs in the foreground against a dedicated loopback gate. The gate requires a secure, HTTP-only, same-site session cookie before forwarding to the Lean bridge. It relies on current Tailscale's HTTPS proxy to set the client IP. Per IP, five denied access attempts, more than 12 tunnel requests, or more than 120 requests in a one-minute window trigger a ten-minute ban. Shared networks can share a limit. Existing sessions are not disconnected by the ban. Limits are in memory and reset on restart.

Console alerts report bans and access events. The private local log at `%LOCALAPPDATA%\Pollux\Windows\funnel.log` records UTC times, IP addresses and gate events with one rotated backup at 1 MiB. Tunnel requests include fingerprint discovery and do not imply a successful SSH login. Codes, cookies and terminal contents are excluded. Protect the console from view. The Go gate and Tailscale are outside the Lean proof boundary.

## App marketplace

After signing in, open **Desktop apps → Marketplace**. Search the built-in apps by name or function. **Remove** hides a shortcut and **Add** brings it back. **Restore all** restores the default layout. Marketplace stays accessible even when you hide every app.

Your browser remembers this layout for the current Pollux site. Changes leave host software, permissions and running sessions alone. Some apps require tools installed on the host. Updates is available on native Windows.

## SSH credential policy

The host defaults to **hardware-only**. Run the command as the desktop account that owns Pollux. Replace `show` with one of the modes below to save a setting across restarts and upgrades.

| Mode | Credentials allowed |
| --- | --- |
| `hardware-only` | Authorized external security keys such as a Titan |
| `device-bound` | Hardware keys and platform credentials ineligible for backup |
| `synced` | Both categories plus backup-eligible passkeys, including iCloud Keychain |

- Native Windows uses `.\Pollux.ps1 -AuthPolicy show`. With an older bootstrap, run the updated package's launcher or `.\pollux-apps.exe auth-policy show` from the updated package.
- Ubuntu, macOS and WSL use `bash setup.sh --auth-policy show` after installing the updated helper.

For example, to allow iPhone passkeys use `.\Pollux.ps1 -AuthPolicy synced` or `bash setup.sh --auth-policy synced`. You must still authorize each key. Changes affect new access. Stop active SSH connections separately if you need immediate revocation. Anyone with shell access as this desktop user can change that user's settings.

**Enforcement.** The host trusts the credential type on the public line you install. WebAuthn backup flags alone cannot prove physical hardware or a specific model. Only install lines generated during a trusted enrollment. Native Windows checks the signed backup flags at each login and requires user verification for passkeys. Keep the complete Pollux comment. Unrecognized key labels are rejected.

OpenSSH verifies the key and user verification before the Pollux forced command checks the class recorded at enrollment. OpenSSH does not pass signed backup flags to that command. Replace any experimental passkey lines lacking `pollux-apps check-auth` with newly generated lines. Unrelated SSH keys and commands outside Pollux remain subject to your sshd configuration. Keep an independent recovery login.

## Sign in with an iPhone or device passkey

1. Open the updated PWA on the same trusted HTTPS hostname each time. Pair the desktop and verify its fingerprint. If an encrypted profile already selects your Titan, use a fresh browser profile to enroll another credential.
2. Check **Use an iPhone or device passkey for SSH** and choose **Set up passkey**. Save **Pollux SSH** with your platform provider and verify with Face ID, Touch ID or the device screen lock.
3. Append the entire public line to the desktop’s authorized keys, keeping the complete command, `verify-required` option and `pollux-device@hostname` or `pollux-passkey@hostname` comment. Keep your Titan line for independent access. Native Windows requires an updated host to accept synced passkeys.
4. On another device with the synced credential, check the same option and choose **Use existing passkey**. If prompted, select **Pollux SSH**. OpenSSH needs the matching public line from a pairing QR or pasted under **Security key options & OpenSSH**. Paste it manually when multiple keys match.

A synced credential lets other devices with access to that passkey sign in after user verification. Keep the Titan as your only authorized key if you require physical possession. Remove the passkey line to revoke future sign-ins across all its copies. **Pollux profile** is a separate passkey that unlocks optional local encrypted settings.

## Use one Titan across browsers

1. **Choose a stable hostname.** Open the same HTTPS hostname on every device. The Pages site, a Tailscale hostname and localhost have separate WebAuthn registrations. A USB-C connector alone does not guarantee support. You need a FIDO2 key with ES256 and a PIN or other user verification. Resident storage is optional.
2. **First device** — Choose **Set up Titan**, verify with the key and add the entire public line to the desktop's authorized keys. Keep `verify-required` and any `pollux-id=` comment intact.
3. **Other devices** — Pair the same desktop, verify its fingerprint and choose **Use existing Titan**. Native Windows v0.4.3 and later send credential IDs automatically over SSH.
4. **OpenSSH** needs the public key before signing. Run `bash setup.sh --pair` again after authorization. With one matching entry, the new QR includes the public key and its credential ID if present. If several entries match or the details do not fit, paste the complete public line under **Security key options & OpenSSH**. Never paste private key material.

**Key storage** — Pollux requests a non-discoverable credential by default. The browser and authenticator make the final storage decision. To request resident storage or select an older discoverable key directly, choose **Security key options & OpenSSH → Use a discoverable credential**. Pollux does not verify manufacturer attestation.

**Credential ID privacy** — Windows v0.4.3 and later send up to 16 distinct IDs for authorized, verification-required keys matching the sign-in hostname. The IDs are stable identifiers, visible before user authentication to clients that can reach SSH and supply the correct Windows username. They cannot sign in by themselves. Only use trusted networks or the protected Funnel entry point. Removing the corresponding public line revokes access.

After signing in on a new device, detach and choose **Encrypt & save** to remember your settings. Without saving, you can still sign in again with your Titan.

**Upgrading from a browser-bound credential** — Existing profiles keep working. Older credentials cannot be converted in place. Keep your recovery login and use a fresh browser profile on the same hostname for the one-time setup. Confirm access from a second browser before removing any old authorized key lines. Forgetting a local profile does not revoke the Titan on the host.

## Pair a desktop

* **QR code** — Standalone Windows opens the QR at startup. Run `.\Pollux.ps1 -Pair` to reopen it or `bash setup.sh --pair` on Ubuntu or macOS. To override the detected or saved private hostname, use `.\Pollux.ps1 -Pair -PrivateHost desktop.example.ts.net` or `bash setup.sh --pair --host desktop.example.ts.net`. A localhost code only works on the desktop. Scan with your phone camera to open the desktop PWA, or use **Pair with QR code** to scan or import the PNG in Pollux. Explicit Pages mode links to the Pages PWA. The link carries public pairing details in a URL fragment that Pollux clears on arrival. If Funnel asks for a PIN, enter it separately. Review the hostname, username and ED25519 fingerprint. An OpenSSH code may also include the authorized public key. Only use a code from your trusted desktop.
* **Trust on first use** — Enter your username and choose **Discover**, or leave the fingerprint blank when connecting. Check the displayed fingerprint against the desktop before accepting. An attacker on the first connection could present their own key.
* **Manual** — Paste the complete `SHA256:…` fingerprint from the desktop.

Registration and SSH authorization are required once per site and host account. Choose **Encrypt & save** to remember the pin with your device passkey. Otherwise it lasts only in this tab. A mismatch blocks sign-in before the Titan prompt. If you intentionally changed the desktop key, disconnect, verify the new key locally, choose **Settings → Replace fingerprint**, pair again and save. Settings also provides profile controls and terminal text size.
