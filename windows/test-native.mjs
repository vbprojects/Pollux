// Run only on a disposable Windows runner with a fresh per-user installation.
import { chromium } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const bash = join(
  process.env.LOCALAPPDATA,
  "Pollux",
  "cygwin64",
  "bin",
  "bash.exe",
);
function cyg(command) {
  return execFileSync(
    bash,
    [
      "-c",
      'export PATH=/usr/bin:/bin; export HOME=$(getent passwd "$(id -u)" | cut -d: -f6); ' +
        command,
    ],
    { encoding: "utf8" },
  ).trim();
}
const user = cyg("id -un");
const pin = cyg('ssh-keygen -lf "$HOME/.pollux/host.pub"').split(" ")[1];
const keys = cyg('cygpath -w "$HOME/.pollux/authorized_keys"');
assert.equal(readFileSync(keys).length, 0);
const service = spawn(
  "pwsh",
  ["-NoProfile", "-File", "./native/Pollux/Pollux.ps1", "-Native"],
  { stdio: "inherit" },
);
let browser, page;
try {
  const url = "http://localhost:8791";
  for (let n = 0; n < 60; n++) {
    assert.equal(service.exitCode, null, "Windows launcher exited");
    if (
      await fetch(url + "/health").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await delay(500);
  }
  browser = await chromium.launch({ channel: "msedge" });
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(20000);
  page.on("pageerror", console.error);
  const dev = await page.context().newCDPSession(page);
  await dev.send("WebAuthn.enable");
  await dev.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "usb",
      automaticPresenceSimulation: true,
      hasUserVerification: true,
      isUserVerified: true,
    },
  });
  await page.goto(url);
  await page.fill("#user", user);
  await page.fill("#pin", pin);
  await page.click("#register");
  await page.waitForSelector("#pub");
  writeFileSync(keys, (await page.inputValue("#pub")) + "\n");
  for (let i = 0; i < 2; i++) {
    await page.click("#connect");
    await page.waitForSelector("#app-shell");
    console.log("Cygwin SSH security-key login passed");
    await page.click("#app-tmux");
    await page.waitForSelector("#apps fieldset button:nth-child(2)");
    await page.click("#apps fieldset button:nth-child(2)");
    await page.waitForSelector("#terminal");
    if (!i) {
      await page.keyboard.type("echo POLLUX-$((21*2))");
      await page.keyboard.press("Enter");
    }
    await page.waitForFunction(() =>
      document.querySelector(".xterm-rows")?.textContent.includes("POLLUX-42"),
    );
    console.log("tmux and native app helper passed");
    await page.click("#home");
    await page.click("#app-codex");
    await page.waitForSelector("#newChat:enabled");
    console.log("Native Codex app-server connected");
    await page.click("#detach");
  }
} catch (e) {
  if (page) console.error((await page.locator("body").innerText()).slice(-900));
  throw e;
} finally {
  writeFileSync(keys, "");
  await browser?.close();
  if (service.exitCode === null)
    execFileSync("taskkill", ["/T", "/F", "/PID", String(service.pid)]);
}
