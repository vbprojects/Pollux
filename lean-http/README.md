# Relay native SSH bridge

Relay serves the PWA and forwards its binary WebSocket to OpenSSH. The browser runs SSH in WASM, checks the host fingerprint and asks your security key to sign. The native host holds no SSH identity and never starts a shell. OpenSSH runs tmux. Lean 4 implements HTTP, upgrade checks, WebSocket frames and socket I/O. The small handshake.c adapter uses OpenSSL EVP to compute the standard WebSocket accept value.

## Run the native ZIP

Use x86-64 Linux with glibc, OpenSSL 3 (libcrypto.so.3), a current OpenSSH server listening on IPv4 loopback with ED25519 host keys and WebAuthn ECDSA-SK support, and tmux in your noninteractive shell PATH. Use a non-root test account. The package includes the browser assets. No Node.js, npm, compiler or Python is needed to serve them.

In the extracted relay directory run

```sh
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
./lean-http/relay-http
```

Open **http://localhost:8791/** for a local test. Use localhost exactly for the WebSocket Origin check. The health check is at /health. Set SSH_PORT to override the default 22. The destination is always 127.0.0.1. Press Ctrl+C to stop the server.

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
3. Select Register key and choose your physical Titan via USB or NFC. This creates a new ES256 WebAuthn credential. Existing ssh-keygen handles cannot be imported. The app requests presence and does not enforce a PIN or verify manufacturer attestation.
4. Copy the entire generated line through a trusted channel and append it to your own ~/.ssh/authorized_keys on the desktop. Preserve all key options. Use mode 700 for ~/.ssh and 600 for authorized_keys. Keep your existing recovery login.
5. Connect, touch the key and use the relay tmux session. Detach leaves it running. Reconnect and touch the key again to resume. You can start Codex from this terminal if installed.

The browser stores the public key, handle, username and fingerprint locally. Changing hostname or clearing storage requires re-enrollment. Remove obsolete authorized_keys lines to revoke access. The forced tmux command still grants a full user shell.

## Rebuild and test

The desktop host uses Lean 4.37.1, a C compiler and OpenSSL 3 development headers. Python 3 is used for socket tests. The toolchain is pinned in lean-http/lean-toolchain, separate from the earlier policy project. From the extracted relay directory, with port 8791 free, run

```sh
(cd lean-http && lean Server.lean)
./lean-http/build.sh
python3 lean-http/test.py
```

The build checks the Lean source, emits Server.c, compiles handshake.c and links the executable with leanc. Only a candidate passing the tests is installed. Edit Server.lean and handshake.c to change the host. The tests use policy.json as an asset fixture only. They use a temporary local TCP listener instead of your SSH daemon. In a Git checkout use the ZIP's public directory or build the frontend separately.

The repository additionally has an optional developer browser test using Playwright and a virtual USB key. With the repository's test dependencies installed, run `RELAY_NATIVE=./lean-http/relay-http node test.mjs` from the repository root. It starts a temporary sshd and tmux server under the test user, checks wrong-fingerprint rejection, terminal I/O and pane continuity. Node is only the browser test driver.

## Verification scope

* dispatchSafe, resolvedOnly and admittedHeaders constrain file actions, methods, paths, host and body framing. readBound and chunkBound check the 8192-byte request limit. headEmpty and getExact check payload selection.
* tunnelGate ties the raw upgrade input to GET /ssh, a single configured Host and Origin, WebSocket version 13 and one syntactically valid key. The outbound function requires evidence of successful admission. The target function constructs a loopback address solely from trusted configuration.
* capacity checks that a successful slot reservation increments the count without exceeding eight. Slots include in-progress HTTP requests. The mutex and task lifecycle are trusted.
* messageBound checks the 1 MiB aggregate limit when appending a permitted fragment. maskRoundTrip proves the per-byte XOR identity. These do not prove end-to-end stream preservation.

Lean checks source-level properties. The compiler, OpenSSL adapter, libuv, runtime, OS, SSH, proxy and filesystem are trusted. No complete RFC compliance, concurrency proof, denial-of-service resistance or production security audit is claimed. The HTTP subset accepts one bodyless request per connection. The WebSocket endpoint supports masked binary messages and fragmentation, ping/pong and close, without compression or text. It applies read and write deadlines, but idle WebSockets between frames can hold slots. Keep access private.
