# Relay native SSH bridge

Relay serves the PWA and forwards its binary WebSocket to OpenSSH. The browser runs SSH in WASM, checks the host fingerprint and asks your security key to sign. The native host holds no SSH identity and never starts a shell. OpenSSH starts tmux and Codex app-server over separate channels. Lean 4 implements HTTP, upgrade checks, WebSocket frames and socket I/O. The small handshake.c adapter uses OpenSSL EVP to compute the standard WebSocket accept value.

The browser runs a second Lean program compiled to WebAssembly. It controls registration, encrypted profile operations, locking, SSH sign-in order and terminal access. JavaScript calls the browser APIs and xterm.js. A Go WebAssembly worker implements SSH. Deploy the public directory as a unit so the worker and controller agree on host verification events.

The native ZIP includes the frontend source and proof scope in source/frontend/README.md and the compiled controller in controller/machine.wasm for inspection. The page loads its own embedded copy from app.js.

## Run the native ZIP

Use x86-64 Linux with glibc, OpenSSL 3 (libcrypto.so.3), a current OpenSSH server listening on IPv4 loopback with ED25519 host keys and WebAuthn ECDSA-SK support, and tmux in your noninteractive shell PATH. Use a non-root test account. The package includes the browser assets. No Node.js, npm, compiler or Python is needed to serve them.

In the extracted relay directory run

```sh
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
./lean-http/relay-http
```

Open **http://localhost:8791/** for a local test. Use localhost exactly for the WebSocket Origin check. The health check is at /health. Set SSH_PORT to override the default 22. The destination is always 127.0.0.1. Press Ctrl+C to stop the server.

## Pollux on GitHub Pages

[Open the PWA](https://vbprojects.github.io/Pollux/) · [Builds and Linux downloads](https://github.com/vbprojects/Pollux/actions/workflows/publish.yml)

On each push to main, GitHub Actions checks the Lean controller, builds the PWA, compiles the native host, runs the host tests and publishes the static assets. Download **pollux-linux-x86_64** from a successful run, unzip it, then run these commands on x86-64 Linux or WSL2.

```sh
sha256sum -c SHA256SUMS
tar xzf pollux-linux-x86_64.tar.gz
cd pollux
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
RELAY_HOST=desktop.example.ts.net RELAY_UI_HOST=vbprojects.github.io ./lean-http/relay-http
```

Replace the example hostname with your private HTTPS reverse proxy hostname. Forward WebSocket upgrades on /ssh to 127.0.0.1:8791, preserving Host and Origin. Enter only that hostname in the Pages **Private bridge hostname** field. The bridge remains private. GitHub serves the browser code and receives no SSH traffic. The host accepts one exact browser origin. Omit RELAY_UI_HOST for same-origin private hosting.

WebAuthn credentials and encrypted profiles are scoped to the site. Moving from localhost or a private site to Pages requires a new registration and public key entry. All projects on vbprojects.github.io share the same browser origin, including storage and WebAuthn scope. Only use this mode if you trust the code and publishers across that entire origin. For isolation, use a dedicated private hostname and the bundled PWA.

## Private mobile setup

Choose the final hostname before enrolling. Use a dedicated, trusted DNS hostname with no untrusted subdomains, on a private network with device access controls. Put a private HTTPS reverse proxy in front of 127.0.0.1:8791. It must support WebSocket upgrade on /ssh, use HTTP/1.1 upstream, preserve the original Host and Origin, and omit Content-Length and Transfer-Encoding on bodyless requests. Example for an existing private Tailscale network with an unused Serve endpoint

```sh
tailscale serve http://127.0.0.1:8791
```

In a second shell, start the binary with the hostname from that private HTTPS URL, in lowercase, without scheme, path or port. Stop any previous instance first.

```sh
RELAY_HOST=desktop.example-tailnet.ts.net ./lean-http/relay-http
```

RELAY_HOST switches the expected browser origin to exactly https:// followed by that hostname on the default HTTPS port. Relay itself always listens on loopback over plain HTTP. A proxy changing Host or adding body framing can cause HTTP 400. Only the header checks have been tested here for this mode.

**Never expose this prototype publicly.** Origin and Host are browser safeguards, not client authentication. A non-browser client can supply both. Anyone who reaches this service can attempt SSH with a loopback source address. Check your SSH loopback trust rules. Only use trusted local files and a trusted TLS proxy. Either can affect the browser code.

## Connect

1. Open the final URL on the device that will use Relay. Install to the home screen before enrolling if desired. Browser storage may be isolated by install or profile.
2. Enter your desktop username and only the SHA256:… field from the trusted desktop command above.
3. Select Register key and choose your physical Titan via USB or NFC. This creates a new ES256 WebAuthn credential. Existing ssh-keygen handles cannot be imported. SSH requests user presence. Relay does not verify manufacturer attestation.
4. Copy the entire generated line through a trusted channel and append it to your own ~/.ssh/authorized_keys on the desktop. Preserve all key options. Use mode 700 for ~/.ssh and 600 for authorized_keys. Keep your existing recovery login.
5. Choose **Encrypt & save** to remember this profile. Create a device passkey and verify it with your screen lock. Without a compatible passkey, keep the tab open.
6. Connect, touch the key and use the relay tmux session. Detach leaves it running. Reconnect and touch the key again to resume. You can start Codex from this terminal if installed.

## Codex sessions and chat

Install and sign in to a recent Codex CLI as the SSH user on the desktop. With WSL, use the same Linux distribution and account as sshd. Check that `codex app-server proxy --help` and `tmux -V` work on the noninteractive SSH PATH. The login shell must understand POSIX case syntax. OpenSSH must allow two simultaneous session channels (MaxSessions at least 2).

**Upgrading a tmux-only or stdio key** — keep a recovery login open. Unlock your existing profile, select **Public key** and copy the updated line. Replace only the old matching Relay line in `~/.ssh/authorized_keys`. Preserve other keys and all generated restrictions. Do not append a duplicate, since OpenSSH may select the old entry first. The key material and encrypted profile stay the same. The updated entry starts the persistent server automatically. Older Relay commands support the terminal only with this client.

After login, Relay shows the host's non-archived interactive sessions, newest updates first. Search covers loaded pages. Open a session to read its history. Sending a message resumes it. **New** accepts an optional absolute host project directory. Tap the arrow or use Ctrl/Cmd+Enter to send. **Stop** interrupts an active turn. Open **Sessions** and select another thread or **New** to run concurrent turns. Each thread has its own draft, approval state and Stop target. Running sessions appear first. Open one after reconnecting to rejoin the live stream. Switch to **Terminal** for the existing tmux session and **Chat** to return. Avoid editing the same thread from two clients at once.

One authenticated SSH connection carries two channels. The PTY runs tmux. Only the exact SSH command relay-codex selects the second path, which starts a dedicated detached tmux server with `tmux -L relay-codex` and uses `codex app-server proxy` to attach to the local Unix socket at `$CODEX_HOME/relay.sock` (default `~/.codex/relay.sock`). The server opens no additional listening port. The app server uses the host account's Codex credentials, permissions and sandbox configuration. Review those settings before connecting. This is full desktop account access.

Relay displays plain text, command activity and changed paths. It handles supported command and file approval prompts with an explicit decision. Unsupported interactions can require the CLI. No drafts or transcripts are saved in Relay browser storage. Codex maintains history on the host. Detach or close the PWA to leave turns running. Work requiring approval may pause or fail until a client can respond. The host, WSL distribution and tmux server must stay running. Reboot, WSL shutdown or terminating the server interrupts turns. Use `tmux -L relay-codex ls` to inspect the server. After work finishes, `tmux -L relay-codex kill-session -t host` stops it. Closing the regular terminal does not stop it. The client limits each incoming protocol frame to 16 MiB, so very large histories may require the CLI.

### Terminal controls

* Change into your project directory in the shell. **New Codex** starts `codex` in a new tmux window at the active pane's directory. **Resume** opens the CLI's conversation picker there with `codex resume`.
* **Windows** opens the live tmux window tree. Use arrows and Enter to select, or Esc to cancel. The bent arrow returns to the last window. Reconnect to return to a running task after detaching.
* Type directly in the terminal or draft a prompt using the phone keyboard. Slash shortcuts edit the draft. **Insert** pastes into whichever pane is active, including a shell. Line breaks and control characters become spaces. Check the pane and pasted text before pressing ↵. Relay clears the draft on insertion or disconnect and never saves it to the profile.
* The expand icon hides the composer and toolbar for more terminal space.

These shortcuts assume tmux's default Ctrl+B bindings and bottom status line. New and Resume wait for the visible tmux colon prompt. This is a UI heuristic on a trusted terminal. Close other menus first. With custom bindings, run `codex` or `codex resume` manually from a shell. The CLI handles its own approvals and account access.

## Local profile encryption

The Titan signs SSH requests. It needs ES256 and user presence. Profile encryption uses a separate platform passkey with WebAuthn PRF and required user verification. The Titan itself can lack PRF.

Choose **Encrypt & save** after registering the Titan. Your device may prompt twice, once to create the Pollux profile passkey and again to check that it can derive an encryption key. Use your device PIN or biometrics for **Unlock with passkey** and **Save changes**. Connect still requires the Titan. Device passkeys can sync through your passkey provider. Relay keeps the encrypted profile in this browser and does not sync it.

**Existing encrypted profiles** — open the same browser and origin, unlock with the original security key and choose **Switch to device passkey**. The old record is replaced only after successful encryption. Cancelling leaves it intact. The SSH credential is unchanged. Older plaintext profiles can use **Encrypt & save** after verifying the fingerprint against the desktop. Their plaintext entries are removed after a successful save.

Relay uses the PRF result with HKDF-SHA-256 to derive a non-exportable AES-256-GCM key in Web Crypto. Each save generates a fresh 32-byte salt and 12-byte IV. The version, origin, passkey ID and salt are bound to the encrypted record. Version 2 keeps the existing `relay.profile.v1` storage slot for atomic replacement. Only the version, passkey ID, salt, IV and authenticated ciphertext are visible. The SSH credential ID, public key line, username, bridge hostname and fingerprint are encrypted. Neither the PRF result nor the encryption key is sent to the worker or host.

**Lock** clears the displayed profile and terminal. Saved profiles lock on reload, page exit and after five idle minutes on the connection form. Browser timers may be delayed in the background. Detach before locking. Connected sessions stay active until disconnected.

Without a compatible device passkey, you can still connect in this tab. Closing an unsaved profile, losing the passkey, changing origin or clearing storage can require re-enrollment. Keep a recovery login. **Setup guide → Forget local profile** clears browser data. Remove the corresponding SSH public key on the host to revoke access. Remove an unused passkey separately in your device's passkey manager.

Encryption protects a stored profile copied from the browser. It cannot protect an unlocked session, prevent rollback to an older valid record, or defend against malicious code served from the trusted origin. A terminal in tmux grants a full user shell. PRF support varies by browser, platform and key model. Virtual-key testing does not establish physical Titan compatibility.

## Rebuild and test

The desktop host uses Lean 4.37.1, a C compiler and OpenSSL 3 development headers. Python 3 is used for socket tests. The toolchain is pinned in lean-http/lean-toolchain, separate from the earlier policy project. From the extracted relay directory, with port 8791 free, run

```sh
(cd lean-http && lean Server.lean)
./lean-http/build.sh
python3 lean-http/test.py
```

The build checks the Lean source, emits Server.c, compiles handshake.c and links the executable with leanc. Only a candidate passing the tests is installed. Edit Server.lean and handshake.c to change the host. The tests use policy.json as an asset fixture only. They use a temporary local TCP listener instead of your SSH daemon. In a Git checkout use the ZIP's public directory or build the frontend separately.

The repository additionally has an optional developer browser test using Playwright and a virtual USB key. With the repository's test dependencies installed, run `RELAY_NATIVE=./lean-http/relay-http node test.mjs` from the repository root. It starts a temporary sshd and tmux server under the test user, checks encrypted persistence and migration, tamper rejection, no-PRF behavior, wrong-fingerprint rejection, terminal I/O and pane continuity. Node is only the browser test driver.

## Verification scope

* dispatchSafe, resolvedOnly and admittedHeaders constrain file actions, methods, paths, host and body framing. readBound and chunkBound check the 8192-byte request limit. headEmpty and getExact check payload selection.
* tunnelGate ties the raw upgrade input to GET /ssh, a single configured Host and Origin, WebSocket version 13 and one syntactically valid key. The outbound function requires evidence of successful admission. The target function constructs a loopback address solely from trusted configuration.
* capacity checks that a successful slot reservation increments the count without exceeding eight. Slots include in-progress HTTP requests. The mutex and task lifecycle are trusted.
* messageBound checks the 1 MiB aggregate limit when appending a permitted fragment. maskRoundTrip proves the per-byte XOR identity. These do not prove end-to-end stream preservation.

Lean checks source-level properties. The compiler, OpenSSL adapter, libuv, runtime, OS, SSH, proxy and filesystem are trusted. No complete RFC compliance, concurrency proof, denial-of-service resistance or production security audit is claimed. The HTTP subset accepts one bodyless request per connection. The WebSocket endpoint supports masked binary messages and fragmentation, ping/pong and close, without compression or text. It applies read and write deadlines, but idle WebSockets between frames can hold slots. Keep access private.
