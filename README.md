# Pollux · Relay

## Set up Windows

[Standalone Windows x64 ZIP](https://github.com/vbprojects/Pollux/releases/latest/download/pollux-windows-native-x86_64.zip) · [Checksums](https://github.com/vbprojects/Pollux/releases/latest/download/SHA256SUMS) · [Windows setup](windows/standalone/README.md)

Extract the ZIP and open regular PowerShell in the Pollux folder. Run `.\Pollux.ps1 -Install -Deps`, follow the printed Codex login instructions, then run `.\Pollux.ps1`. Scan the startup QR with your phone camera or open the printed URL. The embedded SSH endpoint connects to PowerShell through psmux. Setup downloads a checksum-verified copy of psmux if missing. With `-Deps`, it also installs missing Neovim and Codex tools. No Cygwin, WSL or OpenSSH service is needed.

The [compatibility ZIP](https://github.com/vbprojects/Pollux/releases/latest/download/pollux-windows-x86_64.zip) retains the [Cygwin and WSL backends](windows/README.md).

## Updates and Funnel PIN

The standalone Windows host updates its server and bundled PWA together from stable GitHub releases. Upgrade older builds manually once. Use `.\Pollux.ps1 -SetFunnelPin` for an optional reusable access PIN and restart the host. SSH still requires an authorized credential. See [automatic updates](windows/standalone/README.md#automatic-updates) and [PIN setup](windows/standalone/README.md#reusable-funnel-pin).

## Windows startup and Tailscale

The standalone launcher checks the local Tailscale client for its active `.ts.net` hostname. If found, open the printed HTTPS URL from a device on your tailnet. If you have not configured HTTPS forwarding yet, review your tailnet access rules and run `tailscale serve --bg http://127.0.0.1:8791` in another console. Pollux does not change your Tailscale configuration. Scan the startup QR with your phone camera to open the desktop PWA. Check the hostname before opening the link.

Without an active name, Pollux uses http://localhost:8791/ on the desktop. Use `.\Pollux.ps1 -Local` to force this mode or `-PrivateHost desktop.example.ts.net` to select a hostname. Each site has separate WebAuthn credentials and storage. Add `-NoQR` to skip the startup image or `-QrFileOnly` to print its temporary PNG path without opening a viewer.

For optional public access, see [Windows Funnel setup and security controls](windows/standalone/README.md#optional-public-access-on-standalone-windows). This requires a build with the `-Funnel` option. Keep the default private mode if all clients use Tailscale.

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

## Set up Ubuntu or macOS

**macOS release builds are paused.** To use the current code on a Mac, install Homebrew OpenSSL 3, Go, Node, Python 3 and the Lean version in `lean-http/lean-toolchain`. From a checkout run `npm ci && npm run build && go build -o lean-http/pollux-apps ./apps && bash lean-http/build.sh`, then `bash setup.sh --deps`. The standalone download script below is for Ubuntu.

[Download setup.sh](https://vbprojects.github.io/Pollux/setup.sh) · [Open the PWA](https://vbprojects.github.io/Pollux/) · [GitHub Actions builds](https://github.com/vbprojects/Pollux/actions/workflows/publish.yml)

Use a regular desktop account with Bash and curl. The native host supports Ubuntu 24.04 on x86-64 and ARM64, including WSL2, and macOS on Apple Silicon and Intel. On macOS install [Homebrew](https://brew.sh/) first and use a native terminal. No Node, Lean or Go toolchain is needed.

```sh
curl -fsSLo pollux-setup.sh https://vbprojects.github.io/Pollux/setup.sh
less pollux-setup.sh
bash pollux-setup.sh --deps
```

The installer chooses the native package, checks its SHA-256 against the published manifest and creates `~/.local/bin/pollux`. The checksum detects mismatched downloads. You still need to trust the publisher. If you already extracted an Actions package, use the included `bash setup.sh --deps` inside its pollux directory to use those binaries. Omit `--deps` to skip package installs.

* **Ubuntu** — `--deps` installs tmux via apt, a verified private Neovim 0.11.5 if needed and a pinned Codex CLI in `~/.local/bin` if missing. If you need an SSH server, review your network and firewall first. Run `bash pollux-setup.sh --enable-ssh` to install and start OpenSSH. This can expose an SSH listener to your network. The flag does not edit sshd_config.
* **macOS** — `--deps` uses Homebrew for OpenSSL 3, tmux, Neovim and a missing Codex CLI. Enable **System Settings → General → Sharing → Remote Login** for your account.

Sign in with `codex login` as the SSH user. If the installer added the Linux CLI and your shell cannot find it, use `~/.local/bin/codex login`. Check readiness and start the bridge in the foreground.

```sh
bash pollux-setup.sh --check
~/.local/bin/pollux
```

For local use, open http://localhost:8791/. Register the Titan and add your own complete public key line to your SSH account as described below. The setup script leaves authorized_keys untouched. If an older Relay key cannot find Homebrew or the per-user Codex binary on the SSH PATH, replace its line with the latest **Public key** from the PWA.

## Pollux on GitHub Pages

The Pages frontend requires a private HTTPS reverse proxy on the desktop. Configure the bridge using its DNS name, then start it.

```sh
bash pollux-setup.sh --host desktop.example.ts.net --pages --start
```

Use `--host NAME` without `--pages` for private same-origin hosting. Use `--ssh-port N` to target an existing custom loopback SSH port. Re-running the installer keeps these settings in `~/.local/share/pollux/connection` unless you change them. Use `--local` to reset the web origin. Updates take effect when you restart the launcher. Each installation leaves the previous host directory under `~/.local/share/pollux/host.*` so you can keep the old files until you verify the upgrade.

Replace the example hostname with your private HTTPS reverse proxy hostname. Forward WebSocket upgrades on /ssh to 127.0.0.1:8791, preserving Host and Origin. Enter only that hostname in the Pages **Private bridge hostname** field. The bridge remains private. GitHub serves the browser code and receives no SSH traffic. The host accepts one exact browser origin. Omit RELAY_UI_HOST for same-origin private hosting.

WebAuthn credentials and encrypted profiles are scoped to the site. Moving from localhost or a private site to Pages requires a new registration and public key entry. All projects on vbprojects.github.io share the same browser origin, including storage and WebAuthn scope. Only use this mode if you trust the code and publishers across that entire origin. For isolation, use a dedicated private hostname and the bundled PWA.


For the native executable without Node.js, follow the [Lean host instructions](lean-http/README.md). The npm instructions below describe the original JavaScript host.

[Lean in the browser](frontend/README.md) covers the WebAssembly controller, its proofs and the remaining JavaScript adapters. Both hosts use this same client.

A single-desktop SSH terminal for a modern mobile browser. The Go WebAssembly worker runs SSH, checks an ED25519 host fingerprint and requests a WebAuthn signature from the page. The Node service serves static files and pipes binary WebSocket data to one loopback SSH port. It has no SSH identity. OpenSSH verifies the signature and runs tmux.

## Optional Node development host

Use a trusted Linux desktop, Node 22 or newer, tmux on the non-interactive shell PATH and a running OpenSSH server with ECDSA-SK and WebAuthn signature support. Use a regular, non-root account. Choose a test account first. The WebAuthn credential must support ES256 and user presence. A separate device passkey with WebAuthn PRF and user verification protects local storage. The app does not verify Titan brand attestation.

From a Git checkout with the browser assets built, run

```sh
npm ci --omit=dev
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
npm start
```

Open http://localhost:8787 on the desktop for a local test. PORT changes the listener port and SSH_PORT changes the target port (default 22). The listener binds to 127.0.0.1 only.

## Desktop apps over SSH

After login, select an app. **Apps** returns to the launcher. Shell attaches to the shared `relay` session on connection and Codex connects on first use. Both stay connected while you switch views. Use **Refresh** for a current snapshot in other panels. Unsent chat and Notes drafts disappear on disconnect.

* **tmux** lists windows in the relay session, shows pane counts and opens or creates windows in Shell.
* **NVIDIA** reads utilization, temperature and memory from nvidia-smi CSV. **Tailscale** reads local and peer status from tailscale status --json. Both require their CLI on the SSH PATH. Neither changes settings.
* **Notes** edits one UTF-8 scratchpad up to 64 KiB at `~/.local/share/pollux/notes.txt`. Saves check the previous revision. The host file is plaintext. Use the Neovim app for general editing.
* **Jupyter** discovers installed kernels and runs one cell in a fresh kernel per tap. Use a trusted Python 3 environment where `python3 -I -c 'import jupyter_client'` works on the SSH PATH and install a kernel such as ipykernel. Isolated mode skips user site packages. Output is text only. The helper limits the whole command to 25 seconds. Code and installed kernels run with your account privileges. Closing the page does not undo side effects.

**Upgrade** by rerunning the latest setup script and replacing just your existing Pollux authorized_keys line using **Public key** after unlocking. The installer includes `~/.local/bin/pollux-apps`. For development, build it with `go build -o ~/.local/bin/pollux-apps ./apps` from the repository. The helper runs once per exact `relay-apps` SSH request, with no daemon or new public listener. Allow up to six SSH sessions per connection for the terminal, Codex, Neovim and three concurrent requests.

Each panel has a local definition in launcher.js and uses fixed actions in apps/main.go. Pass values over JSON stdin, keep executable arguments separate from data and render replies as text. Never infer authorization from terminal output. The Lean controller checks connection state before dispatch. The Go helper, Python kernel adapter and browser rendering are outside those proofs. Anyone controlling the live page can operate the shell. Use a dedicated trusted HTTPS origin, a non-admin SSH account and trusted PATH entries. Use separate accounts or OS sandboxing for real privilege separation.

## Neovim over SSH

Use the current PWA and host helper together. Existing keys that support `relay-apps` work unchanged. Install Neovim 0.10+ with `bash setup.sh --deps` or `.\Pollux.ps1 -Install -Deps`. Restart Pollux after installation.

1. Sign in and open **Desktop apps → Neovim**. Choose **Files** to browse from the host home folder. Enter a file path to open or create a file. A trailing separator opens a folder. Large folders show up to 500 entries.
2. Tap to place the cursor, swipe vertically to scroll, or hold and drag to select. Use **Insert** to type, **Esc** to return to normal mode and **Save** to write. Saving an unnamed buffer opens a file picker. The keyboard icon shows or dismisses the mobile keyboard.
3. Scroll the upper toolbar sideways for search, commands, undo, redo, yank, put, buffer controls and clipboard paste. **Ctrl** modifies the next letter. Hardware keyboards support Vim keys and Ctrl/Cmd+S. Clipboard paste requires browser permission.
4. Reopen **Neovim** after a disconnect, reload or Pollux server restart to resume the same buffers. Use `:qa` to quit after saving. Choose **Retry** to start a new session.

Shell and Neovim run separately under tmux on Ubuntu and macOS or psmux on native Windows. All clients signed in to the same desktop account share the editor and can see and change unsaved work. Stopping Pollux or revoking a key leaves the programs running. Save regularly. Unsaved state lives in memory and can be lost on logout, reboot, process failure or a multiplexer shutdown.

Pollux starts headless Neovim in a detached `pollux-nvim` session. The helper connects through a private Unix socket or a local Windows named pipe and carries MessagePack RPC over SSH. The browser draws Neovim's external line grid. Neovim opens no TCP listener. User plugins, swap files and persistent command history are disabled. File access and Vim commands run with the desktop user's privileges. The file picker is not a sandbox.

## Codex sessions and chat

Install and sign in to a recent Codex CLI as the SSH user on the desktop. With WSL, use the same Linux distribution and account as sshd. Check that `codex app-server proxy --help` and `tmux -V` work on the noninteractive SSH PATH. The login shell must understand POSIX case syntax. Codex alongside Shell requires MaxSessions of at least 2.

**Upgrading an older key** — keep a recovery login open. Unlock your existing profile, select **Public key** and copy the updated line. Replace only the old matching Relay line in `~/.ssh/authorized_keys`. Preserve other keys and all generated restrictions. Do not append a duplicate, since OpenSSH may select the old entry first. The key material and encrypted profile stay the same. The updated entry starts the persistent server automatically. Old entries lack the relay-apps command.

Open **Codex** to see the host's non-archived interactive sessions, newest updates first. Search covers loaded pages. Open a session to read its history. Sending a message resumes it. **New** accepts an optional absolute host project directory. Tap the arrow or use Ctrl/Cmd+Enter to send. **Stop** interrupts an active turn. Open **Sessions** and select another thread or **New** to run concurrent turns. Each thread has its own draft, approval state and Stop target. Running sessions appear first. Open one after reconnecting to rejoin the live stream. Switch to **Terminal** for the existing tmux session and **Chat** to return. Avoid editing the same thread from two clients at once.

One authenticated SSH connection carries multiple channels. The PTY runs tmux. Only the exact SSH command relay-codex selects the second path, which starts a dedicated detached tmux server with `tmux -L relay-codex` and uses `codex app-server proxy` to attach to the local Unix socket at `$CODEX_HOME/relay.sock` (default `~/.codex/relay.sock`). The server opens no additional listening port. The app server uses the host account's Codex credentials, permissions and sandbox configuration. Review those settings before connecting. This is full desktop account access.

Relay displays plain text, command activity and changed paths. It handles supported command and file approval prompts with an explicit decision. Unsupported interactions can require the CLI. No drafts or transcripts are saved in Relay browser storage. Codex maintains history on the host. Detach or close the PWA to leave turns running. Work requiring approval may pause or fail until a client can respond. The host, WSL distribution and tmux server must stay running. Reboot, WSL shutdown or terminating the server interrupts turns. Use `tmux -L relay-codex ls` to inspect the server. After work finishes, `tmux -L relay-codex kill-session -t host` stops it. Closing the regular terminal does not stop it. The client limits each incoming protocol frame to 16 MiB, so very large histories may require the CLI.

### Terminal controls

* Change into your project directory in the shell. **New Codex** starts `codex` in a new tmux window at the active pane's directory. **Resume** opens the CLI's conversation picker there with `codex resume`.
* **Windows** opens the live tmux window tree. Use arrows and Enter to select, or Esc to cancel. The bent arrow returns to the last window. Reconnect to return to a running task after detaching.
* Type directly in the terminal or draft a prompt using the phone keyboard. Slash shortcuts edit the draft. **Insert** pastes into whichever pane is active, including a shell. Line breaks and control characters become spaces. Check the pane and pasted text before pressing ↵. Relay clears the draft on insertion or disconnect and never saves it to the profile.
* The expand icon hides the composer and toolbar for more terminal space.

Windows and Last window assume tmux’s default Ctrl+B bindings. New and Resume use fixed helper actions on separate SSH channels. Without the helper, run `codex` or `codex resume` manually from a shell. The CLI handles its own approvals and account access.

## Use your phone

Choose the final hostname **before registration**. WebAuthn credentials are scoped to the hostname. Use a dedicated, trusted HTTPS hostname with no untrusted subdomains. A raw LAN IP won't work. One option with Tailscale already active on both devices is to run this on the desktop if its private Serve endpoint is unused

```sh
tailscale serve http://127.0.0.1:8787
```

Keep it running. In another terminal, substitute the exact HTTPS origin printed by Serve, without a trailing slash, and start Relay once

```sh
ORIGIN=https://desktop.example-tailnet.ts.net npm start
```

Alternatively use a private TLS reverse proxy that preserves Origin and forwards WebSocket upgrades on /ssh. Limit network access to your devices. Never expose this proof of concept publicly. Origin checks protect browsers only. Any client that can reach the bridge can attempt SSH as a loopback connection, including any localhost-only authentication policies. Trust the machine serving the PWA since it can change the client code.

1. Open the HTTPS URL on your phone. Install via Add to Home Screen if desired, then launch it before enrolling. Some mobile browsers isolate installed app storage.
2. Pair your desktop using one of the options above.
3. Select **Set up Titan** once and choose your physical Titan via USB or NFC. For an already enrolled Titan, choose **Use existing Titan** as described above.
4. Copy the complete generated line to the desktop via a trusted channel. Append it as one line to that user's ~/.ssh/authorized_keys without overwriting existing entries. Use mode 700 for ~/.ssh and 600 for authorized_keys. Preserve all options including the loopback restriction and forced command selector.
5. Choose **Encrypt & save** to persist the profile. Create a device passkey to unlock it after reload. Existing encrypted profiles can use **Switch to device passkey** after unlocking with the original key.
6. Connect and touch the Titan. The session is named relay. Detach closes the connection and leaves tmux running. Reconnect with another touch. Exiting the last shell ends the session. The touch strip scrolls horizontally. ^B is the default tmux prefix.

Relay encrypts saved profiles using the device passkey’s WebAuthn PRF and AES-256-GCM. The passkey provider may sync the passkey. SSH sign-in uses a separate credential. With no PRF support, new registrations stay in memory only. Existing plaintext records remain until successful migration or manual removal. See [local storage and recovery](lean-http/README.md#local-profile-encryption). The signing key stays on the authenticator. After clearing storage, pair the desktop again and choose Use existing Titan. Remove old authorized_keys lines to revoke access. A tmux shell gives full access as the desktop user. The forced command is not a sandbox. Keep a separate recovery login.

## Build and test from source

Use Go 1.26, Node 22+ and the official Linux x86-64 Lean 4.37.1 toolchain including clang and ld.lld. The frontend has its own lean-toolchain file for elan. Run npm ci, then npm run build, then npm start. The ZIP includes generated public assets. The Git checkout requires the build step.

npm test runs the built app on Linux using Chromium (/usr/bin/chromium or CHROMIUM), a virtual USB CTAP2 authenticator, stock /usr/sbin/sshd and tmux. Run as a regular test user with free loopback ports 18222 and 18787. It creates temporary host and user authorization files in a private directory under the home directory and runs a real shell as that user. It checks rejection of a wrong fingerprint, authorized login, terminal input/output and reattachment to the same pane. Physical Titan, mobile NFC, HTTPS proxy and mobile keyboard behavior still need device testing.

## Host verification

The host uses a **Lean-checked policy**. The whole server is not formally verified. Run `npm run verify` with Lean 4.19.0 on PATH (or elan with the supplied lean-toolchain), development dependencies and the test prerequisites above. Run just `node verify.mjs` to check the proofs and generated data without starting a test server. Neither Go nor Lean is needed to run the prebuilt ZIP.

[Host.lean](Host.lean) defines the following guarantees.

* `admission` proves both directions of the tunnel rule. A matching entry exists exactly for GET /ssh, one Origin equal to the configured origin, fewer than eight active clients, and destination 127.0.0.1. The SSH port comes from trusted local configuration.
* `capacity` and `bounded` prove the count stays at most eight across modeled opens and closes starting from zero. This counts admitted WebSockets. It does not bound pending HTTP requests, OS sockets or resource consumption.
* `staticIsolation` and `uniquePaths` check that static routes are unique, exclude /ssh and map directly to a simple filename, with / mapped to index.html. This assumes a trusted public directory, including its symlinks and contents.

Lean emits policy.json. The verification script compares this file byte for byte, and server.mjs checks its pinned SHA-256 before listening. This catches accidental mismatches. An attacker able to replace the server itself could also replace the digest. To update rules, review the proofs, generate a candidate with `lean --run Host.lean > policy.next`, inspect it, replace policy.json, update expectedDigest and rerun verification.

The trust boundary includes Lean's checker and code generation, JSON serialization, the JavaScript adapter, request parsing, WebSocket client accounting, byte forwarding, Node, ws, the OS, OpenSSH and the TLS proxy. The tests exercise the adapter and a real SSH session but do not prove these components correct. In particular the admission proof assumes an accurate count and sequential updates. The current ws configuration registers each client synchronously during upgrade. Recheck this assumption before changing ws or adding asynchronous admission hooks.

The Origin check is a browser safeguard. It does not authenticate the caller. Continue using a private network with access controls. The proof does not cover denial of service, SSH authentication, the delivered client code or compromise of the host.

[Rattle](https://github.com/anthropics/rattle#security-considerations) was evaluated as an alternative. Its maintainers report known proof gaps and advise against production use. This version retains the Node network adapter.

## Experimental Rattle server

See [rattle/README.md](rattle/README.md) for the standalone, loopback-only HTTP proof of concept. The SSH host described above is unchanged.

## Native Lean SSH bridge

[Native setup](lean-http/README.md) covers the Lean-to-C desktop host. It serves the PWA and forwards binary WebSockets to loopback OpenSSH on port 22 by default. Run ./lean-http/relay-http and visit http://localhost:8791/. The host needs OpenSSL 3 and runs without Node.js.

## Publishing a release

Add release notes at `releases/vX.Y.Z.md` and set `VERSION` to the same new tag (for example `v0.1.0`) in the same commit on main. Actions builds and tests every target, verifies the packages, then creates the tag and GitHub release at that commit. Do not pre-create the tag. For an infrastructure failure, rerun failed jobs on the original run. Existing tags are never updated.

Routine pushes with the same version update the browser on Pages and mirror the published host downloads. These pushes also test native builds independently.
