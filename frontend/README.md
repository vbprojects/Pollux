# Lean in the browser

Relay runs two WebAssembly modules. The main thread runs a freestanding Lean controller embedded in app.js. A separate worker runs SSH in Go. Deploy the entire public directory together because the controller expects the worker to report successful host verification before requesting a signature.

## What runs where

* Machine.lean defines the state transitions, permitted worker events, control visibility, cancellation rules and size checks. Its exported functions use scalar types. The module has no imports and requires no Lean runtime in the browser.
* View.lean defines how controls bind to page elements and computes the header artwork at build time. Generate.lean emits those bindings, touch keys, status text, WebAuthn and encryption settings, and the restricted authorized_keys prefix. It also generates client/policy.go to keep the SSH command and forced tmux command in sync.
* bridge.js holds the current state tags and calls the compiled functions. app.js applies their commands to the DOM, WebAuthn, clipboard, timers, terminal and worker. vault.js handles browser storage and Web Crypto. PRF results and plaintext stay outside the controller. The Go worker checks the pinned SSH fingerprint. OpenSSH verifies the signature.

## Build and check

Use the official Lean 4.37.1 Linux x86-64 distribution with bundled clang and ld.lld, and Node 22+. From the repository root run

```sh
npm run verify:frontend
```

This checks the proofs, emits C, compiles for wasm32, regenerates the configuration and worker constants, then compares the compiled module against Lean evaluation for every phase, profile and event with matching and stale operation IDs. It also checks view flags, boundary values and representative event sequences. Run `npm ci` and `npm run build` with Go 1.26 installed to repeat the checks and bundle both modules for deployment.

## Verification boundary

The theorems cover specific controller decisions. The version 2 vault identity check requires different SSH and platform passkey IDs. The JavaScript adapter supplies the comparison and checks the platform attachment. Version 1 decrypts with the original SSH credential for migration. For example, signing requires the verified phase and a challenge, saving requires the sealing phase and a sealed event, and terminal input requires the online phase. A completion with a different operation ID is ignored. IDs wrap after 2³² increments, so a pending operation must expire before its ID is reused.

These properties assume the adapters report events accurately, preserve operation IDs and execute the selected commands. The proofs do not establish the correctness of the compiler, browser, generated bindings, JavaScript effects, Go SSH stack, xterm.js or cryptographic implementations. A compromised origin can change the application. Protect the host and serve it privately over trusted HTTPS for remote use.

## Codex protocol

Lean generates the fixed SSH selector and proves that transmitting an app-server request requires the online phase and a local request event. The worker cannot generate that event. client/rpc.go reads bounded WebSocket messages from the persistent Codex Unix socket over a separate SSH session. chat.js matches request IDs, renders text nodes, handles streaming notifications and manages in-memory drafts. The protocol implementation, approval UI and host's Codex permissions are outside the Lean proofs. frontend/fixture.mjs is a test-only Unix socket server and proxy for the SSH end-to-end test.
