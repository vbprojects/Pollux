import { vaultName, loadLegacy, forgetLegacy, seal, unseal } from "./vault.js";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import "./landscape.js";

const $ = (s) => document.querySelector(s);
const user = $("#user"),
  pin = $("#pin"),
  register = $("#register"),
  connect = $("#connect"),
  session = $("#session"),
  guide = $("dialog");
const status = (text) => ($("#status").textContent = text);
const base64 = (data) => btoa(String.fromCharCode(...new Uint8Array(data)));
const bytes = (str) => Uint8Array.from(atob(str), (ch) => ch.charCodeAt(0));
const random = () => crypto.getRandomValues(new Uint8Array(32));
const rpId = location.hostname;
let credential, worker, term, fit, saved, pending, idle;
let active = false,
  legacy = false;
const form = $("form");
const save = $("#save"),
  unlock = $("#unlock"),
  lock = $("#lock");
$("#help").onclick = () => guide.showModal();
$("#close").onclick = () => guide.close();
$("#reset").onclick = () => {
  if (
    !confirm(
      "Forget this browser’s Relay profile? You will need to register again. This does not revoke SSH access.",
    )
  )
    return;
  pending?.abort();
  forgetLegacy();
  localStorage.removeItem(vaultName);
  location.reload();
};

function registered(show) {
  $("#label").textContent = "Registered · WebAuthn";
  register.textContent = "Public key";
  $("#pub").value = credential.key;
  $("aside").hidden = !show;
  $("#vault").hidden = false;
  lock.hidden = !saved;
  form.hidden = false;
  $("#locked").hidden = true;
  $("#subtitle").textContent = "Open a secure SSH terminal with tmux.";
  $("#storage").textContent = legacy
    ? "Older profile stored in plaintext. Encrypt it or use Setup guide to forget it."
    : saved
      ? "Encrypted on this device · WebAuthn PRF"
      : "This tab only. Save with a PRF-capable security key.";
  save.textContent = saved ? "Save changes" : "Encrypt & save";
  save.disabled = !!saved;
  connect.disabled = false;
  resetIdle();
}

function restore(profile) {
  credential = profile.credential;
  user.value = profile.user;
  pin.value = profile.pin;
  registered(false);
}

function resetIdle() {
  clearTimeout(idle);
  if (saved && credential && !worker && !pending)
    idle = setTimeout(lockProfile, 300000);
}

function lockProfile() {
  pending?.abort();
  clearTimeout(idle);
  worker?.terminate();
  worker = null;
  active = false;
  term?.dispose();
  term = fit = credential = null;
  $("#terminal").replaceChildren();
  $("#who").textContent = $("#pub").value = user.value = pin.value = "";
  session.hidden = form.hidden = $("aside").hidden = connect.disabled = true;
  $("#locked").hidden = false;
  $("#subtitle").textContent = "Your saved profile is locked on this device.";
  status("");
}
lock.onclick = lockProfile;
for (const event of ["pointerdown", "keydown", "input"])
  document.addEventListener(event, resetIdle);
window.addEventListener("pagehide", () => {
  if (saved) lockProfile();
});
window.addEventListener("storage", (e) => {
  if (e.key === vaultName || e.key === null) {
    lockProfile();
    location.reload();
  }
});
form.oninput = () => {
  if (saved && !pending) {
    save.disabled = false;
    $("#storage").textContent = "Changes are in memory until you save.";
  }
};

try {
  saved = localStorage.getItem(vaultName);
  if (saved !== null) {
    lockProfile();
  } else {
    const previous = loadLegacy();
    legacy = !!previous;
    if (previous) restore(previous);
    else form.hidden = false;
  }
} catch {
  status(
    "Cannot read this browser’s storage. Check site permissions or forget the local profile in Setup guide.",
  );
}

async function accessProfile(opening) {
  if (pending || worker) return;
  if (!opening && !form.reportValidity()) return;
  const operation = (pending = new AbortController());
  const profile = { credential, user: user.value.trim(), pin: pin.value };
  unlock.disabled =
    save.disabled =
    connect.disabled =
    user.disabled =
    pin.disabled =
      true;
  clearTimeout(idle);
  status("Verify with your security key for local storage.");
  try {
    const result = opening
      ? await unseal(saved, operation.signal)
      : await seal(profile, operation.signal);
    operation.signal.throwIfAborted();
    if (localStorage.getItem(vaultName) !== saved)
      throw Error("The saved profile changed. Reload before continuing.");
    if (opening) {
      restore(result);
      status("");
    } else {
      // Replace the old version only after WebAuthn and encryption succeed.
      localStorage.setItem(vaultName, result);
      saved = result;
      forgetLegacy();
      legacy = false;
      registered(!$("aside").hidden);
      status("Profile encrypted. Use Lock when you step away.");
    }
  } catch (e) {
    if (operation.signal.aborted) return;
    const reason =
      e.name === "NotAllowedError"
        ? "Verification cancelled or unavailable. PRF requires a compatible key, browser and PIN or biometric verification."
        : e.name === "OperationError" ||
            e.name === "SyntaxError" ||
            e.name === "InvalidCharacterError"
          ? "Cannot authenticate this profile. Check the key and stored data."
          : e.message;
    status(
      reason +
        (opening ? " Profile remains locked." : " Profile was not saved."),
    );
    save.disabled = false;
  } finally {
    pending = null;
    unlock.disabled = user.disabled = pin.disabled = false;
    connect.disabled = !credential;
    resetIdle();
  }
}
save.onclick = () => accessProfile(false);
unlock.onclick = () => accessProfile(true);
$("#copy").onclick = async () => {
  await navigator.clipboard.writeText(credential.key);
  $("#copy").textContent = "Copied";
};
function sshString(value) {
  const data =
    typeof value === "string" ? new TextEncoder().encode(value) : value;
  const n = new Uint8Array(4);
  new DataView(n.buffer).setUint32(0, data.length);
  return [...n, ...data];
}
register.onclick = async () => {
  if (credential) {
    $("aside").hidden = !$("aside").hidden;
    return;
  }
  register.disabled = true;
  try {
    if (!window.PublicKeyCredential)
      throw Error("WebAuthn needs HTTPS or localhost.");
    status("Insert or tap your Titan security key.");
    const result = await navigator.credentials.create({
      publicKey: {
        rp: { id: rpId, name: "Relay" },
        user: {
          id: random(),
          name: "Relay SSH",
          displayName: "Relay SSH",
        },
        challenge: random(),
        extensions: { prf: {} },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: {
          authenticatorAttachment: "cross-platform",
          residentKey: "discouraged",
          userVerification: "discouraged",
        },
        timeout: 60000,
      },
    });
    const pub = await crypto.subtle.importKey(
      "spki",
      result.response.getPublicKey(),
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["verify"],
    );
    const point = new Uint8Array(await crypto.subtle.exportKey("raw", pub));
    const algo = "sk-ecdsa-sha2-nistp256@openssh.com";
    const blob = [algo, "nistp256", point, rpId].flatMap(sshString);
    const entry = {
      id: base64(result.rawId),
      key:
        'from="127.0.0.1",restrict,pty,command="tmux new-session -A -s relay" ' +
        algo +
        " " +
        base64(blob) +
        " relay@" +
        rpId,
    };

    credential = entry;
    registered(true);
    if (result.getClientExtensionResults().prf?.enabled === false) {
      $("#storage").textContent =
        "PRF unavailable for this registration. Keep this tab open to reuse it.";
      save.disabled = true;
    }
    status("Install the public key on your desktop before connecting.");
  } catch (e) {
    status(e.message);
  } finally {
    register.disabled = false;
  }
};
function disconnect(reason) {
  worker?.terminate();
  worker = null;
  active = false;
  session.hidden = true;
  connect.disabled = !credential;
  resetIdle();
  status(reason);
}
function resize() {
  if (!active) return;
  session.style.height = (window.visualViewport?.height || innerHeight) + "px";
  fit.fit();
  worker.postMessage({ kind: "resize", rows: term.rows, cols: term.cols });
}
window.visualViewport?.addEventListener("resize", resize);
window.addEventListener("resize", resize);
function input(value) {
  if (active) worker.postMessage({ kind: "input", value });
}
$("#detach").onclick = () => disconnect("Detached. Reconnect to resume tmux.");
for (const [label, value] of Object.entries({
  Esc: "\x1b",
  Tab: "\t",
  "^C": "\x03",
  "←": "\x1b[D",
  "↑": "\x1b[A",
  "↓": "\x1b[B",
  "→": "\x1b[C",
  "↵": "\r",
  "^B": "\x02",
})) {
  const button = document.createElement("button");
  button.textContent = label;
  button.onpointerdown = (e) => e.preventDefault();
  button.onclick = () => {
    input(value);
    term.focus();
  };
  $("#keys").append(button);
}
$("form").onsubmit = (e) => {
  e.preventDefault();
  if (!credential || worker || pending) return;
  clearTimeout(idle);
  const username = user.value.trim(),
    fingerprint = pin.value;
  connect.disabled = true;
  $("aside").hidden = true;
  status("Checking desktop identity…");
  term?.dispose();
  term = new Terminal({
    fontSize: innerWidth < 600 ? 13 : 15,
    cursorBlink: true,
    theme: { background: "#10121b", cursor: "#b99aff" },
  });
  fit = new FitAddon();
  term.loadAddon(fit);
  term.onData(input);
  const w = (worker = new Worker("/worker.js"));
  w.onerror = () => w === worker && disconnect("Unable to start SSH worker.");
  w.onmessage = async ({ data: { kind, value } }) => {
    if (w !== worker) return;
    switch (kind) {
      case "ready":
        w.postMessage({
          kind: "start",
          key: credential.key,
          user: username,
          pin: fingerprint,
          url: location.origin.replace(/^http/, "ws") + "/ssh",
          rows: 24,
          cols: 80,
        });
        break;
      case "challenge":
        status("Desktop verified. Touch your Titan to sign in.");
        try {
          const { response: r } = await navigator.credentials.get({
            publicKey: {
              rpId,
              challenge: bytes(value),
              allowCredentials: [
                { type: "public-key", id: bytes(credential.id) },
              ],
              userVerification: "discouraged",
              timeout: 60000,
            },
          });
          w.postMessage({
            kind: "assertion",
            auth: base64(r.authenticatorData),
            client: base64(r.clientDataJSON),
            signature: base64(r.signature),
          });
        } catch (e) {
          if (worker === w) disconnect(e.message);
        }
        break;
      case "connected":
        status("");
        active = true;
        session.hidden = false;
        $("#who").textContent = username + " / tmux · relay";
        term.open($("#terminal"));
        resize();
        term.focus();
        break;
      case "output":
        term.write(bytes(value));
        break;
      case "closed":
        disconnect(
          value.includes("unable to authenticate")
            ? "SSH rejected this key. Check the username and authorized_keys entry."
            : value,
        );
        break;
    }
  };
};
