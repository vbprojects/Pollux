import { createServer } from "node:http";
import { connect } from "node:net";
import { readFile } from "node:fs/promises";
import { WebSocketServer, createWebSocketStream } from "ws";
const port = Number(process.env.PORT || 8787);
const origin = process.env.ORIGIN || "http://localhost:" + port;
if (
  new URL(origin).origin !== origin ||
  !(origin.startsWith("https://") || new URL(origin).hostname === "localhost")
)
  throw Error("Use an exact HTTPS origin or http://localhost:PORT");
const types = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  wasm: "application/wasm",
  webmanifest: "application/manifest+json",
  png: "image/png",
};
const server = createServer(async (req, res) => {
  const file = req.url === "/" ? "index.html" : req.url.slice(1);
  if (!/^[\w.-]+$/.test(file) || !Object.hasOwn(types, file.split(".").pop()))
    return res.writeHead(404).end();
  try {
    const data = await readFile(new URL("./public/" + file, import.meta.url));
    res
      .writeHead(200, {
        "Content-Type": types[file.split(".").pop()],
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
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
server.on("upgrade", (req, socket, head) => {
  if (
    req.url != "/ssh" ||
    req.headers.origin !== origin ||
    wss.clients.size >= 8
  )
    return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    const tcp = connect(Number(process.env.SSH_PORT || 22), "127.0.0.1");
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
