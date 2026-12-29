import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { connect } from "node:net";
import { readFile } from "node:fs/promises";
import { WebSocketServer, createWebSocketStream } from "ws";
// Catch stale or modified generated data before opening a listener.
const rawPolicy = await readFile(new URL("./policy.json", import.meta.url));
const expectedDigest =
  "b3e10e1b0ee01a6e419a867107f2a3f610bf2f21d7ea0955220bb508e0688fa3";
if (createHash("sha256").update(rawPolicy).digest("hex") !== expectedDigest)
  throw Error("Host policy mismatch. Check the build with npm run verify.");
const policy = JSON.parse(rawPolicy.toString("utf8"));
function parsePort(raw) {
  if (!/^[1-9][0-9]{0,4}$/.test(raw) || Number(raw) > 65535)
    throw Error("Invalid port");
  return Number(raw);
}
const port = parsePort(process.env.PORT ?? "8787");
const sshPort = parsePort(process.env.SSH_PORT ?? "22");
if (sshPort === port) throw Error("SSH and HTTP must have separate ports");
const origin = process.env.ORIGIN || "http://localhost:" + port;
if (
  new URL(origin).origin !== origin ||
  !(
    origin.startsWith("https://") ||
    (origin.startsWith("http://") && new URL(origin).hostname === "localhost")
  )
)
  throw Error("Use an exact HTTPS origin or http://localhost:PORT");
// No request data is interpolated into filesystem paths.
const server = createServer(
  { headersTimeout: 10000, requestTimeout: 15000 },
  async (req, res) => {
    const asset = policy.assets.find((a) => a.path === req.url);
    if (!asset || !["GET", "HEAD"].includes(req.method))
      return res.writeHead(404).end();
    try {
      const data = await readFile(
        new URL("./public/" + asset.file, import.meta.url),
      );
      res
        .writeHead(200, {
          "Content-Type": asset.mime,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy":
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' " +
            origin.replace(/^http/, "ws") +
            "; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
        })
        .end(data);
    } catch {
      res.writeHead(404).end();
    }
  },
);
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
server.on("upgrade", (req, socket, head) => {
  // ws adds the client synchronously. No await between lookup and admission.
  const origins = req.headersDistinct.origin ?? [];
  const sameOrigin = origins.length === 1 && origins[0] === origin;
  const rule = policy.tunnels.find(
    (t) =>
      t.method === req.method &&
      t.path === req.url &&
      t.sameOrigin === sameOrigin &&
      t.active === wss.clients.size,
  );
  if (!rule) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    const tcp = connect(sshPort, rule.destination);
    const stream = createWebSocketStream(ws);
    const stop = () => {
      tcp.destroy();
      ws.terminate();
    };
    tcp.on("error", stop).on("close", stop);
    stream.on("error", stop).on("close", stop);
    ws.on("close", stop);
    tcp.pipe(stream).pipe(tcp);
  });
});
server.listen(port, "127.0.0.1", () =>
  console.log("Relay listening for " + origin),
);
