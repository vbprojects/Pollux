import { chromium } from "playwright";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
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
  writeFileSync(
    dir + "/config",
    `Port 18222
ListenAddress 127.0.0.1
AllowUsers ${userInfo().username}
HostKey ${dir}/host
PidFile ${dir}/pid
AuthorizedKeysFile ${dir}/authorized_keys
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
DisableForwarding yes
SetEnv TMUX_TMPDIR=${dir} PATH=${tmux.slice(0, -5)}:/usr/bin:/bin
LogLevel VERBOSE
`,
  );
  daemon = spawn("/usr/sbin/sshd", ["-D", "-e", "-f", dir + "/config"], {
    stdio: "inherit",
  });
  delete env.RELAY_HOST;
  bridge = native
    ? spawn(native, [], { env: { ...env, PATH: "/nonexistent" } })
    : spawn(process.execPath, ["server.mjs"], { env });
  bridge.stderr.pipe(process.stderr);
  await once(bridge.stdout, "data");
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(6500);
  page.on("console", (m) => console.log(m.text().slice(0, 400)));
  page.on("pageerror", console.error);
  const cd = await page.context().newCDPSession(page);
  await cd.send("WebAuthn.enable");
  await cd.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "usb",
      automaticPresenceSimulation: true,
    },
  });
  await page.goto(env.ORIGIN);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await page.fill("#user", userInfo().username);
  await page.fill("#pin", "SHA256:" + "A".repeat(43));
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
  assert.match(await connect(), /fingerprint mismatch/);
  await page.fill("#pin", pin);
  assert.equal(await connect(), "");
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
  await page.click("#detach");
  await connect();
  await page.waitForSelector("#terminal .xterm");
  assert.equal(session(), before);
  console.log("SSH sign-in, PTY input and tmux resume passed");
} finally {
  await browser?.close();
  daemon?.kill();
  bridge?.kill();
  try {
    execFileSync("tmux", ["kill-server"], { env, stdio: "ignore" });
  } catch {}
  rmSync(dir, { recursive: true, force: true });
}
