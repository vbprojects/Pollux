# Relay HTTP in Lean 4

The server is written entirely in Lean. Lean checks the proofs and emits C, then leanc compiles and links the executable with Lean's runtime and TCP library. The dedicated ZIP includes the native x86-64 Linux executable, generated C, Lean source and already-built browser assets. It needs no Node.js, npm, Lean installation or compiler to run. The PWA still runs JavaScript and WASM in the browser.

## Run

From the extracted relay directory, leave the trusted public/ directory in place and run

```sh
./lean-http/relay-http
```

Open http://localhost:8791/ or run `curl -i http://127.0.0.1:8791/health`. Press Ctrl+C to stop. This HTTP experiment serves the existing UI. **Do not register a key at this origin.** It deliberately returns 501 for /ssh. It has no WebSocket bridge, terminal connection, or TLS. Run it locally on a trusted machine.

## Verify and rebuild

Use Lean 4.37.1 for this subdirectory. The enclosing project pins an older version for the earlier policy experiment. With the official Lean distribution on PATH or elan installed, and Python 3 for the tests, run from the extracted relay directory with port 8791 free

```sh
(cd lean-http && lean Server.lean)
./lean-http/build.sh
```

The build script checks the toolchain version, runs `lean -c`, links with `leanc -O2`, runs the tests and installs Server.c and relay-http on success. Edit Server.lean to change the program. Generated C depends on Lean headers and runtime libraries. To test an existing binary independently, run `python3 lean-http/test.py`. The tests read policy.json only as a fixture for expected asset paths and MIME types. The server never reads it. In a source-only checkout use the ZIP's public directory for the prebuilt web assets.

## What the proofs cover

- **dispatchSafe** connects raw bytes to the file action. Every file action has a request of at most 8192 bytes, a parsed GET or HEAD, the correct HEAD flag, and an exact match in the compiled asset list. Only / maps to a different path, /index.html. The filename must be nonempty, have no leading dot and contain only alphanumerics, dots, underscores or hyphens.
- **admittedHeaders** requires exactly one recognized Host value in the parsed fields, with no Content-Length or Transfer-Encoding field.
- **readBound** and **chunkBound** bound the next requested read and show that appending a nonempty chunk within the checked limit increases the buffer size without exceeding 8192 bytes.
- **headEmpty** and **getExact** check the payload selector for HEAD and GET.

These are Lean source-level proofs. The compiler, generated C, runtime, libuv, OS and local filesystem are trusted. The proofs do not establish full HTTP compliance, the correctness of the wire parser against an RFC, absence of symlink redirection, or end-to-end delivery. Keep the working directory and assets under trusted control. The server binds to 127.0.0.1, handles one connection at a time and closes after one request. It accepts a narrow ASCII HTTP/1.1 subset, with separate three-second deadlines for request reads and response writes. A stalled peer can delay other clients. This is a proof of concept.

The integration tests cover GET and HEAD for each file, rejected routes and methods, malformed and duplicate headers, split TCP writes, exact-limit and oversized requests, and recovery after a stalled peer. On Linux the timeout test also checks that only the listening socket remains open.
