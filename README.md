# Relay

A single-desktop SSH terminal for a modern mobile browser. The Go WebAssembly worker runs SSH, checks an ED25519 host fingerprint and requests a WebAuthn signature from the page. The Node service serves static files and pipes binary WebSocket data to one loopback SSH port. It has no SSH identity. OpenSSH verifies the signature and runs tmux.

## Try the prebuilt ZIP

Use a trusted Linux desktop, Node 22 or newer, tmux on the non-interactive shell PATH and a running OpenSSH server with ECDSA-SK and WebAuthn signature support. Use a regular, non-root account. Choose a test account first. The WebAuthn credential must support ES256 and user presence. The app does not require a PIN or verify Titan brand attestation.

From the extracted relay directory run

```sh
npm ci --omit=dev
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
npm start
```

Open http://localhost:8787 on the desktop for a local test. PORT changes the listener port and SSH_PORT changes the target port (default 22). The listener binds to 127.0.0.1 only.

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
4. Copy the complete generated line to the desktop via a trusted channel. Append it as one line to that user's ~/.ssh/authorized_keys without overwriting existing entries. Use mode 700 for ~/.ssh and 600 for authorized_keys. Preserve all options including the loopback restriction and forced tmux command.
5. Connect and touch the Titan. The session is named relay. Detach closes the connection and leaves tmux running. Reconnect with another touch. Exiting the last shell ends the session. The touch strip scrolls horizontally. ^B is the default tmux prefix.

The browser stores the credential handle, public key, username and host fingerprint locally. The signing key stays on the authenticator. Clearing storage or switching browser profiles requires re-enrollment in this prototype. Remove old authorized_keys lines to revoke access. A tmux shell gives full access as the desktop user. The forced command is not a sandbox. Keep a separate recovery login.

## Build and test from source

Use Go 1.26 and Node 22+. Run npm ci, then npm run build, then npm start. The ZIP includes generated public assets. The Git checkout requires the build step.

npm test runs the built app on Linux using Chromium (/usr/bin/chromium or CHROMIUM), a virtual USB CTAP2 authenticator, stock /usr/sbin/sshd and tmux. Run as a regular test user with free loopback ports 18222 and 18787. It creates temporary host and user authorization files in a private directory under the home directory and runs a real shell as that user. It checks rejection of a wrong fingerprint, authorized login, terminal input/output and reattachment to the same pane. Physical Titan, mobile NFC, HTTPS proxy and mobile keyboard behavior still need device testing.
