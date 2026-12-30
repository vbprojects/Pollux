importScripts("./wasm_exec.js");
const go = new Go();
WebAssembly.instantiateStreaming(fetch("./ssh.wasm"), go.importObject)
  .then(({ instance }) => go.run(instance))
  .catch((e) => postMessage({ kind: "closed", value: e.message }));
