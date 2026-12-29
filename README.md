# Relay

For the native executable without Node.js, follow the [Lean host instructions](lean-http/README.md). The npm instructions below describe the original JavaScript host.

[Lean in the browser](frontend/README.md) covers the WebAssembly controller, its proofs and the remaining JavaScript adapters. Both hosts use this same client.

A single-desktop SSH terminal for a modern mobile browser. The Go WebAssembly worker runs SSH, checks an ED25519 host fingerprint and requests a WebAuthn signature from the page. The Node service serves static files and pipes binary WebSocket data to one loopback SSH port. It has no SSH identity. OpenSSH verifies the signature and runs tmux.

## Try the prebuilt ZIP

Use a trusted Linux desktop, Node 22 or newer, tmux on the non-interactive shell PATH and a running OpenSSH server with ECDSA-SK and WebAuthn signature support. Use a regular, non-root account. Choose a test account first. The WebAuthn credential must support ES256 and user presence. Encrypted profile storage additionally requires WebAuthn PRF and user verification. The app does not verify Titan brand attestation.

From the extracted relay directory run

```sh
npm ci --omit=dev
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
npm start
```

Open http://localhost:8787 on the desktop for a local test. PORT changes the listener port and SSH_PORT changes the target port (default 22). The listener binds to 127.0.0.1 only.

## Codex sessions and chat

Install and sign in to a recent Codex CLI as the SSH user on the desktop. With WSL, use the same Linux distribution and account as sshd. Check that `codex app-server --help` and `tmux -V` work on the noninteractive SSH PATH. The login shell must understand POSIX case syntax. OpenSSH must allow two simultaneous session channels (MaxSessions at least 2).

**Upgrading a tmux-only key** — keep a recovery login open. Unlock your existing profile, select **Public key** and copy the updated line. Replace only the old matching Relay line in `~/.ssh/authorized_keys`. Preserve other keys and all generated restrictions. Do not append a duplicate, since OpenSSH may select the old entry first. The key material and encrypted profile stay the same. An older forced tmux command can still run the terminal but cannot start the app server.

After login, Relay shows the host's non-archived interactive sessions, newest updates first. Search covers loaded pages. Open a session to read its history. Sending a message resumes it. **New** accepts an optional absolute host project directory. Tap the arrow or use Ctrl/Cmd+Enter to send. **Stop** interrupts an active turn. One turn can be active in the GUI at a time. Switch to **Terminal** for the existing tmux session and **Chat** to return. Avoid editing the same thread from two clients at once.

One authenticated SSH connection carries two channels. The PTY runs tmux. Only the exact SSH command relay-codex selects the second path, which runs `codex app-server --listen stdio://` without a PTY. The server opens no additional listening port. The app server uses the host account's Codex credentials, permissions and sandbox configuration. Review those settings before connecting. This is full desktop account access.

Relay displays plain text, command activity and changed paths. It handles supported command and file approval prompts with an explicit decision. Unsupported interactions can require the CLI. No drafts or transcripts are saved in Relay browser storage. Codex maintains history on the host. Detach closes both SSH channels. tmux persists, while an active app-server turn may be interrupted. Finish or stop it before detaching. The client limits each incoming protocol line to 16 MiB, so very large histories may require the CLI.

### Terminal controls

* Change into your project directory in the shell. **New Codex** starts `codex` in a new tmux window at the active pane's directory. **Resume** opens the CLI's conversation picker there with `codex resume`.
* **Windows** opens the live tmux window tree. Use arrows and Enter to select, or Esc to cancel. The bent arrow returns to the last window. Reconnect to return to a running task after detaching.
* Type directly in the terminal or draft a prompt using the phone keyboard. Slash shortcuts edit the draft. **Insert** pastes into whichever pane is active, including a shell. Line breaks and control characters become spaces. Check the pane and pasted text before pressing ↵. Relay clears the draft on insertion or disconnect and never saves it to the profile.
* The expand icon hides the composer and toolbar for more terminal space.

These shortcuts assume tmux's default Ctrl+B bindings and bottom status line. New and Resume wait for the visible tmux colon prompt. This is a UI heuristic on a trusted terminal. Close other menus first. With custom bindings, run `codex` or `codex resume` manually from a shell. The CLI handles its own approvals and account access.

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
2. Enter the desktop username and only the SHA256:… field from the desktop command above. Verify this locally.
3. Select Register key and choose your physical Titan via USB or NFC. This creates a fresh WebAuthn credential. Existing ssh-keygen key handles are not imported.
4. Copy the complete generated line to the desktop via a trusted channel. Append it as one line to that user's ~/.ssh/authorized_keys without overwriting existing entries. Use mode 700 for ~/.ssh and 600 for authorized_keys. Preserve all options including the loopback restriction and forced command selector.
5. Choose **Encrypt & save** to persist the profile. Use the same key to unlock it after reload.
6. Connect and touch the Titan. The session is named relay. Detach closes the connection and leaves tmux running. Reconnect with another touch. Exiting the last shell ends the session. The touch strip scrolls horizontally. ^B is the default tmux prefix.

Relay encrypts saved profiles using WebAuthn PRF and AES-256-GCM. With no PRF support, new registrations stay in memory only. Existing plaintext records remain until successful migration or manual removal. See [local storage and recovery](lean-http/README.md#local-profile-encryption). The signing key stays on the authenticator. Clearing storage or switching browser profiles requires re-enrollment in this prototype. Remove old authorized_keys lines to revoke access. A tmux shell gives full access as the desktop user. The forced command is not a sandbox. Keep a separate recovery login.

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
