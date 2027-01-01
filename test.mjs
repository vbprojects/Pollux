import jsQR from "jsqr";
import { chromium } from "playwright";
import {
  symlinkSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { userInfo } from "node:os";
import { once } from "node:events";
import assert from "node:assert/strict";
const dir = mkdtempSync(userInfo().homedir + "/relay-");
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8" });
const native = process.env.RELAY_NATIVE;
const env = {
  ...process.env,
  TMUX_TMPDIR: dir,
  PORT: "18787",
  SSH_PORT: "18222",
  ORIGIN: native ? "http://localhost:8791" : "http://localhost:18787",
};
delete env.TMUX;
let daemon, bridge, browser;
try {
  run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", dir + "/host");
  const pin = run("ssh-keygen", "-lf", dir + "/host.pub").split(" ")[1];
  const tmux = run("which", "tmux").trim();
  run("go", "build", "-o", dir + "/helper", "./apps");
  for (const [name, script] of Object.entries({
    "pollux-apps": `export HOME="${dir}"
if [ "$1" = check-auth ]; then cat "$SSH_USER_AUTH" > "$HOME/auth-info"; fi
exec "$HOME/helper" "$@"`,
    "nvidia-smi": "echo '0, <img src=x>, 21, 256, 4096, 42'",
    tailscale: `echo '{"BackendState":"Running","Self":{"HostName":"desktop"},"Peer":{"key":{"HostName":"phone","Online":true}}}'`,
  }))
    writeFileSync(dir + "/" + name, "#!/bin/sh\n" + script + "\n", {
      mode: 0o700,
    });
  if (process.env.POLLUX_TEST_NVIM)
    symlinkSync(process.env.POLLUX_TEST_NVIM, dir + "/nvim");
  if (process.env.POLLUX_TEST_PYTHON)
    writeFileSync(
      dir + "/python3",
      '#!/bin/sh\nexec "' + process.env.POLLUX_TEST_PYTHON + '" "$@"\n',
      { mode: 0o700 },
    );
  // Use a local CLI fixture so the test needs no account or API calls.
  writeFileSync(
    dir + "/codex",
    `#!/bin/sh
if [ "$1" = app-server ]; then exec "${process.execPath}" "${process.cwd()}/frontend/fixture.mjs" "$2"; fi
echo "CODEX-START $*"
while IFS= read -r line; do echo "SUBMITTED $line"; done
`,
    { mode: 0o700 },
  );
  writeFileSync(
    dir + "/config",
    `Port 18222
ListenAddress 127.0.0.1
AllowUsers ${userInfo().username}
HostKey ${dir}/host
PidFile ${dir}/pid
AuthorizedKeysFile ${dir}/authorized_keys
AuthenticationMethods publickey
ExposeAuthInfo yes
PasswordAuthentication no
KbdInteractiveAuthentication no
DisableForwarding yes
SetEnv CODEX_HOME=${dir} TMUX_TMPDIR=${dir} PATH=${dir}:${tmux.slice(0, -5)}:/usr/bin:/bin
LogLevel VERBOSE
`,
  );
  daemon = spawn("/usr/sbin/sshd", ["-D", "-e", "-f", dir + "/config"], {
    stdio: "inherit",
  });
  delete env.RELAY_HOST;
  async function startBridge() {
    bridge = native
      ? spawn(native, [], { env: { ...env, PATH: "/nonexistent" } })
      : spawn(process.execPath, ["server.mjs"], { env });
    bridge.stderr.pipe(process.stderr);
    await once(bridge.stdout, "data");
  }
  await startBridge();
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: !!process.env.POLLUX_TEST_NVIM,
  });
  page.setDefaultTimeout(6500);
  page.on("console", (m) => console.log(m.text().slice(0, 400)));
  page.on("pageerror", console.error);
  const cd = await page.context().newCDPSession(page);
  await cd.send("WebAuthn.enable");
  const { authenticatorId } = await cd.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        ctap2Version: "ctap2_1",
        hasPrf: false,
        hasUserVerification: true,
        isUserVerified: true,
        hasResidentKey: true,
        transport: "usb",
        automaticPresenceSimulation: true,
      },
    },
  );
  const platform = (hasPrf) =>
    cd.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        ctap2Version: "ctap2_1",
        transport: "internal",
        hasPrf,
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
  const device = await platform(true);
  const ids = async (authenticatorId) =>
    (
      await cd.send("WebAuthn.getCredentials", { authenticatorId })
    ).credentials.map((c) => c.credentialId);
  await page.goto(env.ORIGIN);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  const shot = async (name) => {
    if (process.env.RELAY_SHOTS)
      await page.screenshot({
        path: process.env.RELAY_SHOTS + "/" + name + ".png",
      });
  };
  await page.waitForSelector("#user");
  await shot("pair-login");
  const qr = run(
    dir + "/helper",
    "pair",
    "localhost",
    userInfo().username,
    pin,
  ).trim();
  try {
    // Simulate opening the actual generated PNG with a phone camera.
    const pixels = await page.evaluate(
      async (bytes) => {
        const bitmap = await createImageBitmap(
          new Blob([new Uint8Array(bytes)]),
        );
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = bitmap.width;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
        return Array.from(data.filter((_, i) => i % 4 === 0));
      },
      [...readFileSync(qr)],
    );
    const size = Math.sqrt(pixels.length);
    const link = jsQR(
      Uint8ClampedArray.from(pixels.flatMap((x) => [x, x, x, 255])),
      size,
      size,
    ).data;
    assert.ok(link.startsWith("http://localhost:8791/#pollux-v1="));
    if (native) {
      const camera = await browser.newPage();
      await camera.goto(link);
      await camera.waitForSelector("#trust", { timeout: 6500 });
      assert.equal(camera.url(), env.ORIGIN + "/");
      assert.equal(await camera.innerText("#trustPin"), pin);
      assert.equal(await camera.inputValue("#pin"), "");
      await camera.click("#trust");
      assert.equal(await camera.inputValue("#pin"), pin);
      await camera.close();
      console.log(
        "Camera link opened the PWA and required fingerprint confirmation",
      );
    }
    // Exercise the live decoder with a camera stream from the desktop PNG.
    await page.evaluate(
      async (bytes) => {
        const bitmap = await createImageBitmap(
          new Blob([new Uint8Array(bytes)]),
        );
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = bitmap.width;
        canvas.getContext("2d").drawImage(bitmap, 0, 0);
        navigator.mediaDevices.getUserMedia = async () => {
          delete navigator.mediaDevices.getUserMedia;
          const stream = canvas.captureStream(5);
          window.testTrack = stream.getVideoTracks()[0];
          const redraw = setInterval(() => {
            if (window.testTrack.readyState === "ended") {
              clearInterval(redraw);
              bitmap.close();
            } else canvas.getContext("2d").drawImage(bitmap, 0, 0);
          }, 100);
          return stream;
        };
      },
      [...readFileSync(qr)],
    );
    await page.click("#pair");
    await page.waitForSelector("#trust");
    assert.equal(await page.innerText("#trustPin"), pin);
    assert.equal(
      await page.evaluate(() => window.testTrack.readyState),
      "ended",
    );
    await page.click("#review [data-close]");
    assert.equal(await page.inputValue("#pin"), "");
    await page.click("#pair");
    await page.setInputFiles("#qrFile", qr);
    await page.waitForSelector("#trust");
    assert.equal(await page.innerText("#trustPin"), pin);
    assert.equal(await page.inputValue("#pin"), "");
    await shot("pair-review");
    await page.click("#trust");
    assert.equal(await page.inputValue("#user"), userInfo().username);
    assert.equal(await page.inputValue("#pin"), pin);
    assert.ok(!(await page.isEditable("#pin")));
    await page.click("#settings");
    assert.match(await page.innerText("#settingMethod"), /QR pairing/);
    page.once("dialog", (d) => d.accept());
    await page.click("#changeTrust");
    assert.equal(await page.inputValue("#pin"), "");
  } finally {
    rmSync(qr, { force: true });
  }
  await page.fill("#user", userInfo().username);
  await page.fill("#pin", "SHA256:" + "A".repeat(43));
  await page.click("#openSSH summary");
  await page.check("#discoverableOnly");
  await page.click("#register");
  await page.waitForSelector("#pub");
  writeFileSync(
    dir + "/authorized_keys",
    (await page.inputValue("#pub")) + "\n",
    { mode: 0o600 },
  );
  const connect = async () => {
    await page.click("#connect");
    await page.waitForFunction(
      () =>
        !document.querySelector("#session").hidden ||
        !document.querySelector("#connect").disabled,
    );
    return page.innerText("#status");
  };
  const count = async () =>
    (await cd.send("WebAuthn.getCredentials", { authenticatorId }))
      .credentials[0].signCount;
  const enrolled = (
    await cd.send("WebAuthn.getCredentials", { authenticatorId })
  ).credentials;
  assert.equal(enrolled.length, 1);
  assert.equal(enrolled[0].isResidentCredential, true);
  const original = await page.inputValue("#pub");
  assert.match(original, /,verify-required sk-ecdsa/);
  await page.reload();
  const secondQR = run(
    dir + "/helper",
    "pair",
    "localhost",
    userInfo().username,
    pin,
    "localhost",
    dir + "/authorized_keys",
  ).trim();
  try {
    await page.click("#pair");
    await page.setInputFiles("#qrFile", secondQR);
    await page.click("#trust");
    assert.ok(original.includes(await page.inputValue("#existingPublic")));
    assert.match(await page.inputValue("#existingPublic"), /^sk-ecdsa-/);
  } finally {
    rmSync(secondQR, { force: true });
  }
  await page.reload();
  await page.fill("#user", userInfo().username);
  await page.fill("#pin", "SHA256:" + "A".repeat(43));
  await page.click("#openSSH summary");
  await page.fill("#existingPublic", "invalid public key");
  await page.click("#connect");
  await page.waitForSelector("#register:enabled");
  assert.match(await page.innerText("#status"), /Paste one Pollux/);
  await page.fill("#existingPublic", original);
  const beforeMismatch = await count();
  assert.match(await connect(), /fingerprint mismatch/);
  assert.equal(await count(), beforeMismatch);
  await page.fill("#pin", "");
  await page.click("#discover");
  await page.waitForSelector("#trust");
  await page.click("#trustCancel");
  assert.equal(await page.inputValue("#pin"), "");
  await page.click("#connect");
  await page.waitForSelector("#trust");
  assert.equal(await page.innerText("#trustPin"), pin);
  assert.equal(await count(), beforeMismatch);
  await shot("pair-first");
  await page.click("#trust");
  await page.waitForSelector("#app-settings");
  await page.click("#app-settings");
  assert.equal(await page.innerText("#settingPin"), pin);
  await page.selectOption("#fontSize", "16");
  await page.selectOption("#fontSize", "0");
  await page.click("#settingsDetach");
  console.log(
    "QR review, wrong pin, discovery cancellation, trust before signing and connected settings passed",
  );
  const keyLine = await page.inputValue("#pub");
  assert.equal(keyLine, original);
  assert.deepEqual(await ids(authenticatorId), [enrolled[0].credentialId]);
  console.log("Fresh OpenSSH sign-in reused one discoverable Titan credential");
  const vaultName = "relay.profile.v1";
  const save = async () => {
    await page.click("#save");
    await page.waitForFunction(() => !document.querySelector("#user").disabled);
    return page.evaluate(
      (name) => JSON.parse(localStorage.getItem(name)),
      vaultName,
    );
  };
  assert.equal(await page.evaluate(() => localStorage.length), 0);
  const initial = await save();
  assert.ok(initial, await page.innerText("#status"));
  const [sshId] = await ids(authenticatorId);
  assert.ok(sshId);
  assert.equal(initial.v, 2);
  assert.notEqual(initial.id, sshId);
  assert.deepEqual(await ids(device.authenticatorId), [initial.id]);
  assert.ok(!JSON.stringify(initial).includes(sshId));
  console.log("Saved with separate platform passkey and non-PRF USB key");
  assert.deepEqual(Object.keys(initial).sort(), [
    "ciphertext",
    "id",
    "iv",
    "salt",
    "v",
  ]);
  assert.ok(!JSON.stringify(initial).includes(pin));
  assert.ok(!JSON.stringify(initial).includes(keyLine));
  await page.reload();
  await page.waitForSelector("#unlock");
  assert.equal(await page.inputValue("#pin"), "");
  await page.click("#unlock");
  await page.waitForSelector("#connect");
  assert.equal(await page.inputValue("#pin"), pin);
  assert.equal(await page.inputValue("#user"), userInfo().username);
  assert.equal(await page.isEditable("#pin"), false);
  await page.click("#settings");
  assert.equal(await page.innerText("#settingMethod"), "Trust on first use");
  await shot("settings");
  await page.click("#settingsPage [data-close]");
  assert.equal(await connect(), "");
  await page.waitForSelector("#app-shell");
  await shot("launcher");
  await page.click("#marketplace");
  await shot("marketplace");
  const findApp = page.getByRole("searchbox", { name: "Search apps" });
  await findApp.fill("GPU");
  assert.equal(await page.locator(".catalogRow:visible").count(), 1);
  await page.getByRole("button", { name: "Remove NVIDIA" }).click();
  await findApp.fill("missing app");
  await page.getByText("No matching apps").waitFor();
  await page.click("#home");
  assert.equal(await page.locator("#app-gpu").count(), 0);
  await page.click("#detach");
  await connect();
  await page.waitForSelector("#marketplace");
  assert.equal(await page.locator("#app-gpu").count(), 0);
  await page.click("#marketplace");
  await page.getByRole("button", { name: "Add NVIDIA" }).click();
  await page.getByRole("button", { name: "Remove Shell" }).click();
  await page.getByRole("button", { name: "Restore all" }).click();
  await page.click("#home");
  await page.waitForSelector("#app-shell");
  await page.waitForSelector("#app-gpu");
  console.log("Marketplace search, removal, reconnect, add and restore passed");
  if (process.env.POLLUX_TEST_NVIM) {
    await page.click("#app-neovim");
    const nv = page.locator(".nv");
    const mode = nv.locator(".nvMode");
    await nv.getByText("normal", { exact: true }).waitFor();
    const target = dir + "/touch test.txt";
    writeFileSync(target, "second line\n");
    await nv.getByRole("button", { name: "Browse host files" }).click();
    await nv.getByRole("button", { name: "touch test.txt" }).click();
    await nv.getByText("touch test.txt", { exact: true }).first().waitFor();
    await nv.getByRole("button", { name: "Insert mode" }).click();
    await nv.getByText("insert", { exact: true }).waitFor();
    await page.keyboard.type("Pollux");
    await nv.getByRole("button", { name: "Enter", exact: true }).click();
    await nv.getByRole("button", { name: "Escape" }).click();
    await nv.getByText("normal", { exact: true }).waitFor();
    await nv.getByRole("button", { name: "Save file" }).click();
    await nv.getByText("Saved " + target, { exact: true }).waitFor();
    assert.equal(readFileSync(target, "utf8"), "Pollux\nsecond line\n");
    await nv.locator(".nvGrid").tap({ position: { x: 38, y: 30 } });
    await nv.getByRole("button", { name: "Insert mode" }).tap();
    await nv.getByText("insert", { exact: true }).waitFor();
    await page.keyboard.insertText("Ω");
    await nv.getByRole("button", { name: "Escape" }).tap();
    await nv.getByText("normal", { exact: true }).waitFor();
    await page.waitForSelector('.nv [title*="Unsaved"]');
    const shellPID = () =>
      execFileSync(
        tmux,
        ["display-message", "-t", "relay:", "-p", "#{pane_pid}"],
        { env, encoding: "utf8" },
      ).trim();
    const original = shellPID();
    assert.match(original, /^\d+$/);
    await page.click("#detach");
    const stopped = once(bridge, "exit");
    bridge.kill();
    await stopped;
    await startBridge();
    await connect();
    await page.click("#app-neovim");
    assert.equal(shellPID(), original);
    await nv.getByText("normal", { exact: true }).waitFor();
    await page.waitForSelector('.nv [title*="Unsaved"]');
    await nv.getByRole("button", { name: "Save file" }).tap();
    await page.waitForFunction(
      () => !document.querySelector('.nv [title*="Unsaved"]'),
    );
    assert.equal(readFileSync(target, "utf8"), "Pollux\nΩsecond line\n");
    await page.setViewportSize({ width: 375, height: 420 });
    await page.waitForFunction(
      () => document.querySelector(".nvGrid").clientHeight < 270,
    );
    await shot("neovim-short");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(
      () => document.querySelector(".nvGrid").clientHeight > 400,
    );
    await shot("neovim");
    await page.click("#home");
    await page.click("#app-neovim");
    assert.equal(await mode.textContent(), "normal");
    await nv.getByRole("button", { name: "Command", exact: true }).tap();
    await page.keyboard.type("qa");
    await nv.getByRole("button", { name: "Enter", exact: true }).tap();
    await nv.getByText("Offline", { exact: true }).waitFor();
    await nv.getByRole("button", { name: "Restart Neovim" }).tap();
    await nv.getByText("normal", { exact: true }).waitFor();
    await page.click("#home");
    console.log(
      "Shell PID and unsaved Neovim edit survived disconnect and bridge restart",
    );
  }
  if (process.env.POLLUX_TEST_PYTHON) {
    await page.click("#app-jupyter");
    await page.selectOption("#apps select", "python3");
    await page.fill("#apps textarea", "6*7");
    await page.click("#apps fieldset button");
    await page.getByText("42", { exact: true }).waitFor({ timeout: 26000 });
    await shot("jupyter");
    await page.click("#home");
  }
  await page.click("#app-gpu");
  await page.waitForSelector("#apps meter");
  assert.equal(await page.locator("#apps img").count(), 0);
  assert.match(await page.innerText("#apps"), /<img src=x>/);
  await page.click("#home");
  await page.click("#app-tailscale");
  await page.getByText("phone", { exact: true }).waitFor();
  await page.click("#home");
  await page.click("#app-notes");
  await page.fill("#apps textarea", "<b>hello</b>");
  await page.click("#apps fieldset button");
  await page.getByText("Saved on host", { exact: true }).waitFor();
  await page.click("#home");
  await page.click("#app-tmux");
  await page.waitForSelector("#apps fieldset button:nth-child(2)");
  await shot("windows");
  await page.click("#apps fieldset button:nth-child(2)");
  await page.waitForSelector("#terminal");
  await page.click("#home");
  await page.click("#app-codex");
  await page.waitForSelector(".thread");
  await shot("sessions");
  await page.fill("#search", "SSH");
  assert.equal(await page.locator(".thread").count(), 1);
  await page.fill("#search", "");
  await page.locator(".thread").first().click();
  await page.waitForSelector(".agentMessage");
  await shot("chat");
  await page.setViewportSize({ width: 1140, height: 780 });
  await shot("desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  async function sendChat(text) {
    await page.fill("#message", text);
    await page.click("#sendChat");
    await page.waitForFunction(
      () => document.querySelector("#message").value === "",
    );
  }
  await sendChat("approval test");
  await page.waitForSelector("#approval button");
  assert.match(await page.innerText("#approval"), /git status/);
  await page.click("#back");
  await page.locator(".thread:not(.running)").first().click();
  await sendChat("stop test");
  await page.click("#back");
  assert.equal(await page.locator(".thread.running").count(), 2);
  await shot("concurrent");
  await page.click(".thread.waiting");
  await page.click("#approval button");
  await page.waitForSelector("#interrupt", { state: "hidden" });
  assert.ok(await page.isHidden("#approval"));
  await page.click("#back");
  await page.reload();
  await page.click("#unlock");
  assert.equal(await connect(), "");
  await page.click("#app-codex");
  await page.click(".thread.running");
  await page.click("#interrupt");
  await page.waitForSelector("#interrupt", { state: "hidden" });
  await page.click("#back");
  console.log(
    "Concurrent turns, background approval, reload and scoped stop passed",
  );
  await page.click("#newChat");
  await page.fill("#directory", "/home/me/relay");
  await sendChat("stop test");
  await page.click("#interrupt");
  await page.waitForSelector("#chatError");
  assert.match(await page.innerText("#chatError"), /Turn stopped/);
  await sendChat("<em>draft</em>");
  assert.equal(await page.locator("#timeline em").count(), 0);
  assert.ok((await page.innerText("#timeline")).includes("<em>draft</em>"));
  assert.equal(await page.evaluate(() => localStorage.length), 1);
  await page.click("#mode");
  console.log(
    "Session list, history, streaming, approval denial, new chat and interrupt passed",
  );
  await page.keyboard.type("echo RELAY-$((21*2))");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    document.querySelector(".xterm-rows")?.textContent.includes("RELAY-42"),
  );
  const session = () =>
    execFileSync(
      tmux,
      ["display-message", "-p", "-t", "relay", "#{pane_id} #{pane_pid}"],
      { env, encoding: "utf8" },
    );
  const before = session();
  assert.ok(before.trim());
  // Non-interactive shell startup files can replace the SSH PATH.
  writeFileSync(
    dir + "/fixture-shell",
    `#!/bin/sh
export PATH="${dir}:/usr/bin:/bin"
exec /bin/sh "$@"
`,
    { mode: 0o700 },
  );
  execFileSync(
    tmux,
    ["set-option", "-t", "relay", "default-shell", dir + "/fixture-shell"],
    { env },
  );
  await page.click("#launch");
  const screen = (text) =>
    page.waitForFunction(
      (text) =>
        document.querySelector(".xterm-rows")?.textContent.includes(text),
      text,
    );
  await screen("CODEX-START");
  assert.notEqual(session(), before);
  await page.click("#shortcuts button:first-child");
  assert.equal(await page.inputValue("#prompt"), "/status");
  await page.fill("#prompt", "one\ntwo\x1b[0m");
  await page.click("#insert");
  await screen("one two [0m");
  assert.equal(await page.inputValue("#prompt"), "");
  assert.ok(!(await page.innerText(".xterm-rows")).includes("SUBMITTED"));
  await page.click("#keys button:nth-child(8)");
  await screen("SUBMITTED one two [0m");
  await page.click("#previous");
  await screen("RELAY-42");
  assert.equal(session(), before);
  await page.click("#resume");
  await screen("CODEX-START resume");
  await page.click("#windows");
  await page.waitForFunction(() =>
    document.querySelector(".xterm-rows")?.textContent.includes("(0)"),
  );
  await page.click("#keys button:first-child");
  await screen("CODEX-START resume");
  await page.click("#expand");
  assert.ok(await page.isHidden("#composer"));
  await page.click("#expand");
  await page.fill("#prompt", "discard this draft");
  await page.click("#previous");
  await screen("RELAY-42");
  assert.equal(session(), before);
  console.log(
    "Codex launch, draft insertion, resume and window switching passed",
  );

  await page.click("#detach");
  await connect();
  await page.click("#app-notes");
  await page.waitForSelector("#apps textarea");
  assert.equal(await page.inputValue("#apps textarea"), "<b>hello</b>");
  await page.click("#home");
  await page.click("#app-codex");
  await page.waitForSelector(".thread");
  assert.equal(await page.innerText("#timeline"), "");
  await page.click("#mode");
  await page.waitForSelector("#terminal .xterm");
  assert.equal(session(), before);
  assert.equal(await page.inputValue("#prompt"), "");
  console.log(
    "Encrypted reload, SSH sign-in, PTY input and tmux resume passed",
  );
  await page.click("#detach");
  await page.fill("#user", "new-profile-name");
  const updated = await save();
  assert.equal(initial.id, updated.id);
  assert.deepEqual(await ids(device.authenticatorId), [initial.id]);
  assert.notEqual(initial.iv, updated.iv);
  assert.notEqual(initial.salt, updated.salt);
  assert.ok(!JSON.stringify(updated).includes("new-profile-name"));
  await page.click("#lock");
  for (const field of ["#user", "#pin", "#pub"])
    assert.equal(await page.inputValue(field), "");
  await page.click("#unlock");
  await page.waitForSelector("#user");
  assert.equal(await page.inputValue("#user"), "new-profile-name");

  // Hold an actual Web Crypto completion across Lock. A stale async
  // response must never overwrite a previously encrypted profile.
  await page.evaluate(() => {
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    crypto.subtle.encrypt = async (...args) => {
      const result = await encrypt(...args);
      await new Promise((resolve) => {
        window.releaseEncryption = resolve;
      });
      return result;
    };
  });
  await page.fill("#user", "cancelled-edit");
  await page.click("#save");
  await page.waitForFunction(() => !!window.releaseEncryption);
  await page.click("#lock");
  await page.evaluate(() => window.releaseEncryption());
  await page.waitForSelector("#unlock");
  assert.deepEqual(
    await page.evaluate(
      (name) => JSON.parse(localStorage.getItem(name)),
      vaultName,
    ),
    updated,
  );
  assert.equal(await page.inputValue("#user"), "");
  console.log("Late Web Crypto completion after lock rejected");

  // Simulate an older plaintext profile with the USB credential.
  await page.evaluate(
    ({ id, key, pin }) => {
      localStorage.clear();
      localStorage.credential = JSON.stringify({ id, key });
      localStorage.pin = pin;
      localStorage.user = "legacy-profile";
    },
    { id: sshId, key: keyLine, pin },
  );
  await page.reload();
  assert.match(await page.innerText("#storage"), /plaintext/);
  const migrated = await save();
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), [
    vaultName,
  ]);
  await page.reload();
  await page.click("#unlock");
  await page.waitForSelector("#user");
  assert.equal(await page.inputValue("#user"), "legacy-profile");

  // Change the ciphertext without changing the key or salt.
  await page.evaluate((name) => {
    const record = JSON.parse(localStorage.getItem(name));
    record.ciphertext =
      (record.ciphertext.startsWith("A") ? "B" : "A") +
      record.ciphertext.slice(1);
    localStorage.setItem(name, JSON.stringify(record));
  }, vaultName);
  await page.reload();
  await page.click("#unlock");
  await page.waitForFunction(() => !document.querySelector("#unlock").disabled);
  assert.match(await page.innerText("#status"), /remains locked/);
  assert.equal(await page.inputValue("#user"), "");
  assert.ok(await page.isHidden("form"));
  assert.notEqual(
    migrated.ciphertext,
    await page.evaluate(
      (name) => JSON.parse(localStorage.getItem(name)).ciphertext,
      vaultName,
    ),
  );
  page.once("dialog", (d) => d.accept());
  await page.click("#help");
  await page.click("#reset");
  await page.waitForSelector("#register");
  assert.equal(await page.evaluate(() => localStorage.length), 0);
  await cd.send("WebAuthn.removeVirtualAuthenticator", device);
  const noPrf = await platform(false);
  await cd.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
  const external = await cd.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "usb",
      hasResidentKey: false,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.fill("#user", "session-only");
  await page.fill("#pin", pin);
  await page.click("#register");
  await page.waitForSelector("#pub");
  assert.equal(await page.evaluate(() => localStorage.length), 0);
  assert.ok(await page.isEnabled("#save"));
  assert.equal(await save(), null);
  assert.match(await page.innerText("#status"), /PRF/);
  assert.ok(await page.isEnabled("#connect"));
  console.log(
    "Re-save, lock, migration, tamper rejection, reset and no-PRF checks passed",
  );
  const nonResidentLine = await page.inputValue("#pub");
  assert.match(nonResidentLine, /,verify-required sk-ecdsa/);
  assert.match(nonResidentLine, / pollux-id=\S+$/);
  const [nonResident] = (await cd.send("WebAuthn.getCredentials", external))
    .credentials;
  assert.equal(nonResident.isResidentCredential, false);
  writeFileSync(dir + "/authorized_keys", nonResidentLine + "\n");
  await page.reload();
  await page.fill("#user", userInfo().username);
  await page.fill("#pin", pin);
  await page.click("#openSSH summary");
  await page.fill("#existingPublic", nonResidentLine + "!");
  assert.match(await connect(), /Invalid Pollux credential ID/);
  await page.reload();
  const hintedQR = run(
    dir + "/helper",
    "pair",
    "localhost",
    userInfo().username,
    pin,
    "localhost",
    dir + "/authorized_keys",
  ).trim();
  try {
    await page.click("#pair");
    await page.setInputFiles("#qrFile", hintedQR);
    await page.click("#trust");
    assert.ok(
      (await page.inputValue("#existingPublic")).endsWith(
        "pollux-id=" + nonResident.credentialId,
      ),
    );
  } finally {
    rmSync(hintedQR, { force: true });
  }
  await page.click("#connect");
  await page.waitForSelector("#app-shell");
  assert.deepEqual(await ids(external.authenticatorId), [
    nonResident.credentialId,
  ]);
  console.log("Non-discoverable FIDO2 fallback and fresh OpenSSH login passed");
  await page.click("#detach");
  await page.reload();
  await page.fill("#user", userInfo().username);
  await page.fill("#pin", pin);
  await cd.send("WebAuthn.removeVirtualAuthenticator", noPrf);
  await cd.send("WebAuthn.removeVirtualAuthenticator", external);
  const phone = await cd.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: true,
      defaultBackupEligibility: true,
      defaultBackupState: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.check("#sshPasskey");
  assert.equal(await page.innerText("#register"), "Set up passkey");
  await page.click("#register");
  await page.waitForSelector("#pub");
  const phoneLine = await page.inputValue("#pub");
  assert.match(phoneLine, /,verify-required sk-ecdsa/);
  assert.match(phoneLine, / pollux-passkey@localhost$/);
  const [phoneKey] = (await cd.send("WebAuthn.getCredentials", phone))
    .credentials;
  assert.equal(phoneKey.userName, "Pollux SSH");
  assert.ok(
    phoneKey.isResidentCredential &&
      phoneKey.backupState &&
      phoneKey.backupEligibility,
  );
  assert.match(phoneLine, /pollux-apps check-auth synced/);
  const policy = (value) =>
    execFileSync(dir + "/helper", ["auth-policy", value], {
      env: { ...env, HOME: dir },
      encoding: "utf8",
    });
  assert.match(policy("show"), /hardware-only/);
  writeFileSync(dir + "/authorized_keys", phoneLine + "\n");
  for (const mode of ["hardware-only", "device-bound"]) {
    assert.equal(policy(mode).trim(), "Pollux SSH policy: " + mode);
    await page.click("#connect");
    await page
      .locator("#status")
      .filter({ hasText: "Desktop policy blocked" })
      .waitFor();
    await page.waitForSelector("#connect:enabled");
  }
  const checkKey = () =>
    execFileSync(dir + "/helper", ["check-ssh-key", dir + "/authorized_keys"], {
      env: { ...env, HOME: dir },
      input: readFileSync(dir + "/auth-info"),
      stdio: ["pipe", "ignore", "pipe"],
    });
  assert.throws(checkKey, /blocked/);
  assert.match(policy("synced"), /synced/);
  checkKey();
  console.log(
    "Host blocked synced credentials under hardware-only and device-bound",
  );
  await page.click("#connect");
  await page.waitForSelector("#app-shell");
  await page.click("#detach");
  await page.reload();
  const phoneQR = run(
    dir + "/helper",
    "pair",
    "localhost",
    userInfo().username,
    pin,
    "localhost",
    dir + "/authorized_keys",
  ).trim();
  try {
    await page.click("#pair");
    await page.setInputFiles("#qrFile", phoneQR);
    await page.click("#trust");
    assert.ok(await page.isChecked("#sshPasskey"));
    await page.click("#connect");
    await page.waitForSelector("#app-shell");
    console.log(
      "Synced platform passkey enrollment and fresh OpenSSH QR login passed",
    );
    await page.click("#detach");
    const phoneVault = await save();
    assert.ok(phoneVault, await page.innerText("#status"));
    assert.notEqual(phoneVault.id, phoneKey.credentialId);
    assert.equal((await ids(phone.authenticatorId)).length, 2);
    await page.reload();
    await page.click("#unlock");
    await page.waitForSelector("#connect");
    assert.equal(await page.innerText("#sshType"), "Device passkey");
    assert.equal(await connect(), "");
    await page.waitForSelector("#app-shell");
    console.log("Device SSH and profile passkeys stayed separate after unlock");
  } finally {
    rmSync(phoneQR, { force: true });
  }
} finally {
  await browser?.close();
  daemon?.kill();
  bridge?.kill();
  try {
    execFileSync("tmux", ["kill-server"], { env, stdio: "ignore" });
  } catch {}
  try {
    execFileSync("tmux", ["-L", "pollux-nvim", "kill-server"], {
      env,
      stdio: "ignore",
    });
  } catch {}
  try {
    execFileSync("tmux", ["-L", "relay-codex", "kill-server"], {
      env,
      stdio: "ignore",
    });
  } catch {}
  rmSync(dir, { recursive: true, force: true });
}
