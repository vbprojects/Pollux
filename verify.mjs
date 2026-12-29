import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const lean = (args) => execFileSync("lean", args, { encoding: "utf8" });
const toolchain = readFileSync("lean-toolchain", "utf8").trim().split(":v")[1];
assert.ok(lean(["--version"]).includes("version " + toolchain + ","));
const generated = lean(["--run", "Host.lean"]);
assert.equal(
  readFileSync("policy.json", "utf8"),
  generated,
  "Runtime policy differs from Lean output",
);
console.log("Lean proofs checked and policy.json matches byte for byte");
