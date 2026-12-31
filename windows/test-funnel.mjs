// Disposable Windows runner only. Simulate the HTTPS terminator on loopback.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import WebSocket from "ws";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const cli = resolve("mock-cli");
execFileSync("go", [
  "build",
  "-o",
  join(cli, "tailscale.exe"),
  "./windows/fake-tailscale.go",
]);
process.env.PATH = cli + ";" + process.env.PATH;
const args = [
  "-NoProfile",
  "-File",
  "./native/Pollux/Pollux.ps1",
  "-Funnel",
  "-NoQR",
];
const blocked = spawnSync("pwsh", args, {
  env: { ...process.env, POLLUX_TEST_BUSY: "1" },
  timeout: 15000,
  encoding: "utf8",
});
assert.equal(blocked.status, 1);
assert.match(blocked.stderr, /empty Tailscale Serve/);
async function runGate(fixed) {
  const service = spawn("pwsh", args, { stdio: ["ignore", "pipe", "inherit"] });
  let output = "";
  service.stdout.setEncoding("utf8").on("data", (chunk) => {
    output += chunk;
  });
  const host = "desktop.example.ts.net";
  const headers = {
    Host: host,
    Origin: "https://" + host,
    "X-Forwarded-Proto": "https",
    "X-Forwarded-For": "192.0.2.1",
    "Tailscale-Funnel-Request": "?1",
  };
  try {
    for (let i = 0; i < 100 && !output.includes("Test proxy: http"); i++) {
      assert.equal(service.exitCode, null);
      await delay(200);
    }
    const url = output.match(/Test proxy: (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
    if (fixed) {
      assert.ok(
        !output.includes(fixed) && !output.includes("Pollux access code:"),
      );
    }
    const code = fixed || output.match(/Pollux access code: ([A-Z2-7]+)/)?.[1];
    assert.ok(url && code && !url.endsWith(":8791"));
    function call(path, body, cookie) {
      return new Promise((ok, fail) => {
        request(
          url + path,
          {
            method: body ? "POST" : "GET",
            headers: {
              ...headers,
              "Content-Type": "application/x-www-form-urlencoded",
              Cookie: cookie || "",
            },
          },
          (r) => {
            r.resume();
            ok(r);
          },
        )
          .on("error", fail)
          .end(body);
      });
    }
    assert.equal((await call("/ssh")).statusCode, 403);
    const login = await call("/access", "code=" + code);
    assert.equal(login.statusCode, 303);
    const cookie = login.headers["set-cookie"][0].split(";")[0];
    assert.equal((await call("/", null, cookie)).statusCode, 200);
    const ws = new WebSocket(url.replace("http:", "ws:") + "/ssh", {
      headers: { ...headers, Cookie: cookie },
      handshakeTimeout: 5000,
    });
    try {
      await new Promise((ok, fail) => {
        const timer = setTimeout(() => fail(Error("SSH banner timeout")), 6000);
        ws.once("message", (data) => {
          clearTimeout(timer);
          if (data.toString().startsWith("SSH-2.0-")) ok();
          else fail(Error("Invalid SSH banner"));
        });
        ws.once("error", fail);
      });
    } finally {
      ws.terminate();
    }
    const log = readFileSync(
      join(process.env.LOCALAPPDATA, "Pollux", "Windows", "funnel.log"),
      "utf8",
    );
    assert.ok(
      log.includes("SSH tunnel requested") &&
        !log.includes(code) &&
        !log.includes(cookie),
    );
    console.log("Funnel preflight, access gate and native SSH upgrade passed");
  } finally {
    if (service.exitCode === null)
      execFileSync("taskkill", ["/T", "/F", "/PID", String(service.pid)]);
  }
}
await runGate();
// Exercise the secure PowerShell prompts with synthetic input in the disposable account.
execFileSync("pwsh", [
  "-NoProfile",
  "-Command",
  `
$ErrorActionPreference='Stop'
function Read-Host { ConvertTo-SecureString '4872965013' -AsPlainText -Force }
./native/Pollux/Pollux.ps1 -SetFunnelPin
`,
]);
const protectedPin = readFileSync(
  join(process.env.LOCALAPPDATA, "Pollux", "Windows", "funnel-pin.dpapi"),
);
assert.ok(!protectedPin.includes("4872965013"));
await runGate("4872965013");
await runGate("4872965013");
execFileSync("pwsh", [...args.slice(0, 3), "-ClearFunnelPin"]);
console.log("Windows fixed PIN survived restart and was cleared");
