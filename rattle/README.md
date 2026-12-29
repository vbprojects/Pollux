# Relay HTTP proof of concept

This is a standalone Rattle HTTP server for local experiments on x86-64 Linux with AVX2. It listens on IPv4 loopback at port 8790. It runs without Node, a compiler or a separate file server. Use only a trusted local machine and trusted clients. Rattle is an unaudited research preview with [known limitations](https://github.com/anthropics/rattle#security-considerations).

## Try the prebuilt ZIP

From the extracted relay directory, with the supplied public directory in place, run

```sh
./rattle/relay-http
```

Open http://localhost:8790/ or run `curl -i http://127.0.0.1:8790/health` in another shell. Stop with Ctrl+C. To test the binary with the server stopped, run `python3 rattle/test.py`.

The root serves the existing Relay UI. **The Rattle experiment serves HTTP only.** Do not enroll a key here. The /ssh route returns 501 and never opens an outbound connection. For terminal access, use the separate host described in the [main README](../README.md). Browser storage is specific to each origin.

## Behavior

* Accepts a single GET or HEAD per TCP connection. The request must use HTTP/1.1 and one Host header for localhost:8790 or 127.0.0.1:8790. Only a narrow ASCII header subset is supported. Request bodies and transfer encoding are unsupported.
* Only literal asset paths in src/main.rt can select files. Query strings and unknown targets return 404. The tests compare each asset, MIME type and byte length with the files specified by the existing Relay policy. This is a separate implementation from the Lean-generated policy.
* Headers are limited to 8192 bytes, including the final CRLF pair. The read loop has a three-second budget. Socket writes have a three-second timeout per operation. The process handles connections sequentially, so a slow client can delay others. No TLS, keep-alive, WebSocket upgrade, authentication or full HTTP compliance is claimed.

## Rebuild with checks

The source is Rattle's Rust dialect. The build uses the [rattleup community release](https://github.com/mikamika06/rattleup/releases/tag/rattle-3237c1496) of upstream commit `3237c1496bb7566637d2bacf51c67d8c984d4e56`. The following commands install the compiler in a temporary directory. The archive is about 882 MiB. Only use trusted build inputs.

```sh
tools=$(mktemp -d)
curl -fL https://github.com/mikamika06/rattleup/releases/download/rattle-3237c1496/rattle-x86_64-linux.tar.zst -o "$tools/rt.zst"
echo "71fce15c5c67b74e81a5236d9e5d1a3018adb6ad7244cd82bafa6cd810b3d78f  $tools/rt.zst" | sha256sum -c - &&
tar --zstd -xf "$tools/rt.zst" -C "$tools" &&
export PATH="$tools/rattle-x86_64-linux/bin:$PATH"
echo "f33002fbf311d44a0c1d4df229dbcbed5bdb06e401a992fb12f615fdc35747e0  $tools/rattle-x86_64-linux/bin/rattle" | sha256sum -c - &&
./rattle/build.sh
```

In a source checkout, generate the public assets first with `npm ci && npm run build`. The ZIP already includes them. The build uses Python 3 for the socket tests and requires a free port 8790.

## What was checked

The script runs `rattle-run --proved` with no additional axioms. It installs the candidate only after a compiler verdict and passing live tests. The crate uses the automatic AnTT tactic in proofs/Lib.antt. The total function read_end has two explicit postconditions. It always returns at most 8192, and its return value exceeds the input cursor whenever the cursor is below 8192. The caller uses it as the exclusive upper bound of the read slice.

The verdict relies on the community package's precomputed library proofs, the compiler and Rattle's machine model and assumptions. The compiler hash was checked against the value reported by independent builders. The library proofs were not independently rebuilt. No theorem here establishes HTTP correctness, file isolation, termination of the server, freedom from panics, or resilience to denial of service. The file contents, working directory and filesystem are trusted. Keep this off public networks.
