import { build } from "esbuild";
import { copyFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
rmSync("public/wasm_exec.js", { force: true });
copyFileSync(
  execFileSync("go", ["env", "GOROOT"], { encoding: "utf8" }).trim() +
    "/lib/wasm/wasm_exec.js",
  "public/wasm_exec.js",
);
execFileSync(
  "go",
  ["build", "-trimpath", "-ldflags=-s -w", "-o", "public/ssh.wasm", "./client"],
  { env: { ...process.env, GOOS: "js", GOARCH: "wasm" }, stdio: "inherit" },
);
await build({
  entryPoints: ["app.js"],
  bundle: true,
  minify: true,
  outdir: "public",
});
