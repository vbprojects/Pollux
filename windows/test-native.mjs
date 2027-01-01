// Run only on a disposable Windows runner with a fresh per-user installation.
import { chromium } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

assert.equal(process.env.GITHUB_ACTIONS, "true");
const user = process.env.USERNAME;
const state = join(process.env.LOCALAPPDATA, "Pollux", "Windows");
const installed = execFileSync("./native/Pollux/pollux-apps.exe", ["install"], {
  encoding: "utf8",
});
const pin = installed.match(/SHA256:[A-Za-z0-9+/]{43}/)[0];
const keys = join(state, "authorized_keys");
const cache = join(state, "updates");
const candidate = "v999.0.1";
const staged = join(cache, candidate);
const pending = join(cache, "pending");
const active = join(cache, "active");
assert.ok(!existsSync(active) && !existsSync(pending) && !existsSync(staged));
assert.equal(readFileSync(keys).length, 0);
const service = spawn(
  "pwsh",
  [
    "-NoProfile",
    "-File",
    "./native/Pollux/Pollux.ps1",
    "-Local",
    "-QrFileOnly",
  ],
  { stdio: ["ignore", "pipe", "inherit"] },
);
let startup = "";
service.stdout.setEncoding("utf8").on("data", (chunk) => {
  startup += chunk;
  process.stdout.write(chunk);
});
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
  const { authenticatorId } = await dev.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        ctap2Version: "ctap2_1",
        transport: "usb",
        hasResidentKey: true,
        automaticPresenceSimulation: true,
        hasUserVerification: true,
        isUserVerified: true,
      },
    },
  );
  await page.goto(url);
  for (let n = 0; n < 50 && !startup.includes(".png"); n++) await delay(100);
  const qr = startup.match(/Public pairing image: (.+?\.png)/)?.[1];
  assert.ok(qr, "Expected a startup pairing image");
  try {
    await page.click("#pair");
    await page.setInputFiles("#qrFile", qr);
    await page.click("#trust");
    assert.equal(await page.inputValue("#user"), user);
    assert.equal(await page.inputValue("#pin"), pin);
    console.log("Windows host QR pairing passed");
  } finally {
    rmSync(qr, { force: true });
  }
  await page.click("#openSSH summary");
  await page.check("#discoverableOnly");
  await page.click("#register");
  await page.waitForSelector("#pub");
  writeFileSync(keys, (await page.inputValue("#pub")) + "\n");
  for (let i = 0; i < 2; i++) {
    if (i === 1) {
      await page.reload();
      await page.fill("#user", user);
      await page.fill("#pin", pin);
      assert.equal(await page.evaluate(() => localStorage.length), 0);
      assert.equal(await page.innerText("#connectLabel"), "Use existing Titan");
    }
    await page.click("#connect");
    await page.waitForSelector("#app-shell");
    if (!i) {
      await page.click("#marketplace");
      await page.getByRole("button", { name: "Remove Updates" }).click();
      await page.click("#home");
      assert.equal(await page.locator("#app-updates").count(), 0);
      await page.click("#marketplace");
      await page.getByRole("button", { name: "Add Updates" }).click();
      await page.click("#home");
      await page.waitForSelector("#app-updates");
    }
    const { credentials } = await dev.send("WebAuthn.getCredentials", {
      authenticatorId,
    });
    assert.equal(credentials.length, 1);
    assert.ok(credentials[0].isResidentCredential);
    console.log(
      i
        ? "Fresh Windows sign-in reused one discoverable Titan credential"
        : "Windows SSH security-key login passed",
    );
    await page.click("#app-updates");
    if (!i) {
      // Stub GitHub metadata in the disposable extraction only. The candidate
      // has no digest so staging must reject it before downloading anything.
      const script = "./native/Pollux/Update.ps1";
      const original = readFileSync(script);
      try {
        writeFileSync(
          script,
          original +
            `
function Get-Download($URL,$Path,$Limit) {
    [IO.File]::WriteAllText($Path, '{"tag_name":"v999.0.0","draft":false,"prerelease":false,"assets":[]}')
}
`,
        );
        await page.getByText("Check for updates", { exact: true }).click();
        await page.getByText("Stage update", { exact: true }).click();
        await page.getByText(/Update failed/).waitFor();
        console.log(
          "SSH update check and rejection of unsigned candidate passed",
        );
      } finally {
        writeFileSync(script, original);
      }
    }
    await page.click("#home");
    await page.click("#app-tmux");
    await page.waitForSelector("#apps fieldset button:nth-child(2)");
    await page.click("#apps fieldset button:nth-child(2)");
    await page.waitForSelector("#terminal");
    if (!i) {
      await page.waitForFunction(() =>
        document.querySelector(".xterm-rows")?.textContent.includes("PS "),
      );
      await page.keyboard.type(
        "$proof=21*2; Write-Output ('POLLUX-' + $proof)",
      );
      await page.keyboard.press("Enter");
    }
    await page.waitForFunction(() =>
      document.querySelector(".xterm-rows")?.textContent.includes("POLLUX-42"),
    );
    if (!i) {
      await page.click("#windows");
      await page.getByText("＋ New window", { exact: true }).click();
      await page.waitForSelector("#terminal");
      await page.waitForFunction(() => {
        const output = document.querySelector(".xterm-rows")?.textContent;
        return output?.includes("PS ") && !output.includes("POLLUX-42");
      });
      await page.click("#previous");
      await page.waitForFunction(() =>
        document
          .querySelector(".xterm-rows")
          ?.textContent.includes("POLLUX-42"),
      );
      console.log("PowerShell window creation and switching passed");
    }
    console.log("ConPTY and native app helper passed");
    await page.click("#home");
    await page.click("#app-codex");
    await page.waitForSelector("#newChat:enabled");
    console.log("Native Codex app-server connected");
    if (!i) {
      await page.click("#detach");
      continue;
    }

    await page.click("#home");
    await page.click("#app-neovim");
    const nv = page.locator(".nv");
    await nv.getByText("normal", { exact: true }).waitFor();
    await nv.getByRole("button", { name: "Insert mode" }).click();
    await nv.getByText("insert", { exact: true }).waitFor();
    await page.keyboard.insertText("persisted");
    await nv.getByRole("button", { name: "Escape" }).click();
    await page.waitForSelector('.nv [title*="Unsaved"]');
    // Simulate a verified, staged copy on this disposable runner.
    cpSync("native/Pollux", staged, { recursive: true });
    writeFileSync(join(staged, "VERSION"), candidate);
    writeFileSync(pending, candidate);
    await page.click("#home");
    await page.click("#app-updates");
    const restart = page.getByText("Restart and apply", { exact: true });
    page.once("dialog", (dialog) => dialog.dismiss());
    await restart.click();
    assert.ok(existsSync(pending));
    page.once("dialog", (dialog) => dialog.accept());
    await restart.click();
    await page.getByText("Restart requested", { exact: true }).waitFor();
    for (
      let n = 0;
      n < 100 && !startup.includes("Updated host and PWA to " + candidate);
      n++
    ) {
      assert.equal(service.exitCode, null);
      await delay(200);
    }
    assert.equal(readFileSync(active, "utf8"), candidate);
    assert.ok(!existsSync(pending));
    await page.reload();
    await page.fill("#user", user);
    await page.fill("#pin", pin);
    await page.click("#connect");
    await page.click("#app-updates");
    await page.getByText("Running " + candidate, { exact: true }).waitFor();
    await page.click("#home");
    await page.click("#app-neovim");
    await page.waitForSelector('.nv [title*="Unsaved"]');
    await page.click("#home");
    await page.click("#app-shell");
    await page.waitForSelector("#terminal");
    await page.waitForFunction(() =>
      document.querySelector(".xterm-rows")?.textContent.includes("PS "),
    );
    await page.keyboard.type("Write-Output ('RESTORED-' + $proof)");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() =>
      document
        .querySelector(".xterm-rows")
        ?.textContent.includes("RESTORED-42"),
    );
    console.log(
      "Remote restart preserved PowerShell state and the dirty Neovim buffer",
    );
    await page.click("#detach");
  }
  // Start with no browser profile and no imported public line. The only
  // source of the non-discoverable ID is the Windows SSH challenge.
  await page.reload();
  await page.fill("#user", user);
  await page.fill("#pin", pin);
  assert.equal(await page.isChecked("#discoverableOnly"), false);
  await page.click("#register");
  await page.waitForSelector("#pub");
  const hinted = await page.inputValue("#pub");
  assert.match(hinted, / pollux-id=\S+$/);
  writeFileSync(keys, hinted + "\n");
  await page.reload();
  await page.fill("#user", user);
  await page.fill("#pin", pin);
  assert.equal(await page.inputValue("#existingPublic"), "");
  assert.equal(await page.evaluate(() => localStorage.length), 0);
  for (let i = 0; i < 2; i++) {
    await page.click("#connect");
    await page.waitForSelector("#app-shell");
    await page.click("#detach");
  }
  const { credentials } = await dev.send("WebAuthn.getCredentials", {
    authenticatorId,
  });
  assert.equal(credentials.length, 2);
  const reused = credentials.find((c) => !c.isResidentCredential);
  assert.equal(reused.credentialId, hinted.split("pollux-id=")[1]);
  assert.ok(reused.signCount >= 2);
  console.log(
    "Fresh Windows SSH sign-in and reconnect reused the server-provided non-resident credential ID",
  );
  const policy = (mode) =>
    execFileSync(
      "pwsh",
      [
        "-NoProfile",
        "-File",
        "./native/Pollux/Pollux.ps1",
        "-AuthPolicy",
        mode,
      ],
      { encoding: "utf8" },
    );
  assert.match(policy("show"), /hardware-only/);
  // Leave the Titan authorized while using a synced device passkey.
  await dev.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
  const phone = await dev.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      defaultBackupEligibility: true,
      defaultBackupState: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.reload();
  await page.fill("#user", user);
  await page.fill("#pin", pin);
  await page.check("#sshPasskey");
  await page.click("#register");
  await page.waitForSelector("#pub");
  const line = await page.inputValue("#pub");
  assert.match(line, / pollux-passkey@localhost$/);
  writeFileSync(keys, hinted + "\n" + line + "\n");
  await page.reload();
  await page.fill("#user", user);
  await page.fill("#pin", pin);
  await page.check("#sshPasskey");
  await page.click("#connect");
  await page.waitForSelector("#connect:enabled");
  assert.ok(
    (await dev.send("WebAuthn.getCredentials", phone)).credentials[0]
      .signCount > 0,
  );
  assert.ok(await page.isHidden("#app-shell"));
  assert.match(policy("synced"), /synced/);
  await page.click("#connect");
  await page.waitForSelector("#app-shell");
  const [key] = (await dev.send("WebAuthn.getCredentials", phone)).credentials;
  assert.ok(key.isResidentCredential && key.backupState && key.signCount > 0);
  assert.match(policy("hardware-only"), /hardware-only/);
  console.log(
    "Windows enforced the hardware default and accepted the authorized synced passkey after opt-in",
  );
} catch (e) {
  if (page) console.error((await page.locator("body").innerText()).slice(-900));
  throw e;
} finally {
  writeFileSync(keys, "");
  await browser?.close();
  if (service.exitCode === null)
    execFileSync("taskkill", ["/T", "/F", "/PID", String(service.pid)]);
  for (const marker of [active, pending]) rmSync(marker, { force: true });
  rmSync(staged, { recursive: true, force: true, maxRetries: 10 });
}
