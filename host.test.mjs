import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { WebSocket } from "ws";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
const policy = JSON.parse(readFileSync("policy.json"));
const loopback = "127.0.0.1";
let accepted = 0;
const echo = createServer((socket) => {
  accepted++;
  socket.on("error", () => socket.destroy());
  socket.pipe(socket);
});
echo.listen(0, loopback);
await once(echo, "listening");
const origin = "http://localhost:18788";
const host = spawn(process.execPath, ["server.mjs"], {
  env: {
    ...process.env,
    PORT: "18788",
    SSH_PORT: String(echo.address().port),
    ORIGIN: origin,
  },
});
host.stderr.pipe(process.stderr);
const clients = [];
async function open(path, headers) {
  const ws = new WebSocket("ws://127.0.0.1:18788" + path, {
    headers,
    handshakeTimeout: 2000,
  });
  clients.push(ws);
  await once(ws, "open");
  return ws;
}
try {
  await Promise.race([
    once(host.stdout, "data"),
    once(host, "exit").then(() => {
      throw Error("Host exited");
    }),
  ]);
  const url = "http://127.0.0.1:18788";
  for (const a of policy.assets) {
    const r = await fetch(url + a.path);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), a.mime);
    assert.deepEqual(
      Buffer.from(await r.arrayBuffer()),
      readFileSync("public/" + a.file),
    );
  }
  for (const path of [
    "/policy.json",
    "/Host.lean",
    "/ssh",
    "/unknown.js",
    "/app.js?x",
  ]) {
    assert.equal((await fetch(url + path)).status, 404);
  }
  assert.equal((await fetch(url + "/", { method: "POST" })).status, 404);
  for (const headers of [
    {},
    { Origin: "null" },
    { Origin: origin + ".example" },
    { Origin: [origin, origin] },
  ]) {
    await assert.rejects(open("/ssh", headers), { code: "ECONNRESET" });
  }
  for (const path of ["/", "/ssh?x", "/ssh/"])
    await assert.rejects(open(path, { Origin: origin }), {
      code: "ECONNRESET",
    });
  assert.equal(accepted, 0);
  const sockets = await Promise.all(
    Array.from({ length: 8 }, () => open("/ssh", { Origin: origin })),
  );
  for (const ws of sockets) {
    const data = Buffer.from([0, 255, 1, 127, 128]);
    const result = once(ws, "message");
    ws.send(data);
    assert.deepEqual((await result)[0], data);
  }
  await assert.rejects(open("/ssh", { Origin: origin }), {
    code: "ECONNRESET",
  });
  assert.equal(accepted, 8);
  const closed = once(sockets[0], "close");
  sockets[0].close();
  await closed;
  await sleep(50);
  await open("/ssh", { Origin: origin });
  console.log(
    "Host assets, admission, connection limit, slot reuse and binary echo passed",
  );
} finally {
  clients.forEach((ws) => ws.terminate());
  host.kill();
  echo.close();
}
