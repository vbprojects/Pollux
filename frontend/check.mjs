import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const config = JSON.parse(readFileSync(".build/config.json"));
const oracle = JSON.parse(readFileSync(".build/vectors.json"));
const mod = new WebAssembly.Module(readFileSync(".build/machine.wasm"));
assert.deepEqual(WebAssembly.Module.imports(mod), []);
const w = new WebAssembly.Instance(mod).exports;
const actual = [];
for (const s of config.phases.keys())
  for (const p of config.profiles.keys()) {
    for (const e of config.events.keys()) {
      const c = w.relay_command(s, p, e, 7, 7);
      actual.push(
        c,
        w.relay_command(s, p, e, 7, 6),
        w.relay_phase(s, c),
        w.relay_profile(p, c),
        w.relay_rotate(c),
        w.relay_worker(e),
        w.relay_aside(0, c),
        w.relay_aside(1, c),
      );
    }
    for (const f of config.controls.keys())
      actual.push(w.relay_control(s, p, f));
  }
assert.deepEqual(actual, oracle);
assert.equal(w.relay_metadata(0, 32, 12), 0);
assert.equal(w.relay_metadata(1, 32, 12), 1);
assert.equal(w.relay_metadata(1024, 32, 12), 0);
for (const v of [0, 1, 2, 3]) {
  assert.equal(w.relay_identity(v, 1), Number(v === 1));
  assert.equal(w.relay_identity(v, 0), Number(v === 2));
}
assert.equal(w.relay_prf(0, 32), 0);
assert.equal(w.relay_prf(1, 31), 0);
assert.equal(w.relay_prf(1, 32), 1);
console.log(
  actual.length,
  "Lean/WASM state, command and view comparisons passed",
);

// Product-level traces independent of the generated reference vectors.
function trace(initial, mode) {
  let s = config.phases.indexOf(initial),
    p = config.profiles.indexOf(mode),
    epoch = 1;
  return (event, expected, source = epoch) => {
    const c = w.relay_command(
      s,
      p,
      config.events.indexOf(event),
      epoch,
      source,
    );
    assert.equal(
      config.commands[c],
      expected,
      config.phases[s] + " + " + event,
    );
    s = w.relay_phase(s, c);
    p = w.relay_profile(p, c);
    epoch += w.relay_rotate(c);
    return epoch;
  };
}
const fresh = trace("boot", "empty");
fresh("empty", "showForm");
fresh("connect", "launch");
fresh("ready", "start");
fresh("challenge", "ignore");
fresh("closed", "retryDiscovery");
fresh("save", "ignore");
fresh("connect", "launch");
fresh("ready", "start");
fresh("verified", "acceptHost");
fresh("challenge", "sign");
fresh("assertion", "submit");
fresh("connected", "attach");
fresh("detach", "disconnect");
fresh("save", "protect");
const test = trace("boot", "empty");
test("ciphertext", "wipe");
test("connect", "ignore");
test("decrypted", "ignore");
test("unlock", "openVault");
test("failure", "failed");
test("connect", "ignore");
test("unlock", "openVault");
test("decrypted", "ignore");
test("keyReady", "decrypt");
test("decrypted", "restore");
test("edit", "markEdited");
const saveEpoch = test("save", "protect");
test("sealed", "ignore");
test("keyReady", "encrypt");
test("connect", "ignore");
test("lock", "wipe");
test("sealed", "ignore", saveEpoch);
test("unlock", "openVault");
test("decrypted", "ignore");
test("keyReady", "decrypt");
test("decrypted", "restore");
const old = test("connect", "launch");
test("ready", "start");
test("challenge", "ignore");
test("connected", "ignore");
test("input", "ignore");
test("closed", "disconnect");
test("connect", "launch");
test("ready", "start");
test("verified", "ignore", old);
test("challenge", "ignore");
test("verified", "acceptHost");
test("challenge", "sign");
test("challenge", "ignore");
test("assertion", "submit");
test("connected", "attach");
test("idle", "ignore");
test("input", "write");
test("detach", "disconnect");
test("idle", "wipe");
assert.equal(w.relay_point(65, 4, 253), 1);
assert.equal(w.relay_point(33, 2, 10), 0);
assert.equal(w.relay_record(1, 1, 65536), 1);
assert.equal(w.relay_record(1, 1, 65537), 0);
console.log("Lock, cancellation, stale session and SSH ordering checks passed");
for (let i = 0; i < 256; i++)
  assert.equal(w.relay_printable(i), Number(i >= 32 && (i < 127 || i >= 160)));
for (const i of [8232, 8233]) assert.equal(w.relay_printable(i), 0);
