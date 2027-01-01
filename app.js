// Browser effects for the Lean controller. No direct UI event starts an SSH
// session, requests a signature, or writes the profile.
import { config, controller, lean } from "./frontend/bridge.js";
import {
  vaultName,
  usesTitan,
  loadLegacy,
  forgetLegacy,
  prepareSave,
  prepareOpen,
} from "./vault.js";
import { createPairing } from "./pairing.js";
import { createLauncher } from "./launcher.js";
import { createChat } from "./chat.js";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
// Lean computes the landscape once at build time.
const ctx = document.querySelector("canvas").getContext("2d");
const gradient = ctx.createLinearGradient(0, 0, 0, 57);
config.scene.gradient.forEach((color, i, all) =>
  gradient.addColorStop(i / (all.length - 1), color),
);
ctx.fillStyle = gradient;
ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
for (const [color, rectangles] of config.scene.layers) {
  ctx.fillStyle = color;
  for (const rect of rectangles) ctx.fillRect(...rect);
}

const $ = (s) => document.querySelector(s);
const user = $("#user"),
  pin = $("#pin"),
  form = $("form"),
  guide = $("dialog"),
  session = $("#session");
const state = controller(),
  can = state.control;
const base64 = (data) => btoa(String.fromCharCode(...new Uint8Array(data)));
const bytes = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
const auth = config.auth,
  rpId = location.hostname;
const random = () =>
  crypto.getRandomValues(new Uint8Array(auth.challengeBytes));
const status = (text) => ($("#status").textContent = text);
const bridge = $("#bridge");
const sshPasskey = $("#sshPasskey");
const usingPasskey = () =>
  credential ? !!credential.passkey : sshPasskey.checked;
sshPasskey.onchange = render;
const hosted =
  location.hostname.endsWith(".github.io") ||
  new URL(".", location.href).pathname !== "/";
$("#bridgeField").hidden = !hosted;
bridge.required = hosted;
let launcher,
  chat,
  credential,
  saved,
  idle,
  worker,
  term,
  fit,
  request,
  operation;

let manualLocked = false;
const settings = $("#settingsPage");
let pairingMethod = "manual";
const endpoint = (host) =>
  hosted
    ? "wss://" + host + "/ssh"
    : location.origin.replace(/^http/, "ws") + "/ssh";
const pairing = createPairing({
  hosted,
  endpoint,
  editable: () => can("editing") && !pin.value,
  accept(data, method, next) {
    if (hosted) bridge.value = data.host;
    user.value = data.user;
    pin.value = data.pin;
    pairingMethod = method;
    if (!credential && data.public) {
      sshPasskey.checked = !!data.passkey;
      $("#existingPublic").value =
        "sk-ecdsa-sha2-nistp256@openssh.com " +
        data.public +
        (data.id
          ? " pollux-id=" + data.id
          : data.passkey
            ? " " + passkeyComment(data.passkey === "device")
            : "");
    }
    dispatch("edit");
    render();
    status("Desktop pinned in this tab. Encrypt & save to remember it.");
    if (data.public && !credential)
      status("OpenSSH public key loaded. Verify with your SSH credential.");
    if (next === "connect") form.requestSubmit();
    if (next === "save") $("#save").click();
  },
});

const font = $("#fontSize");
try {
  font.value = localStorage.getItem("pollux.font") || "0";
} catch {}
if (!font.value) font.value = "0";
const fontSize = () => Number(font.value) || lean.relay_font(innerWidth);
font.onchange = () => {
  try {
    if (font.value === "0") localStorage.removeItem("pollux.font");
    else localStorage.setItem("pollux.font", font.value);
  } catch {
    $("#settingNotice").textContent = "Text size applies to this tab only.";
  }
  if (term) {
    term.options.fontSize = fontSize();
    dispatch("resize");
  }
};

function trustUI() {
  const editing = can("editing");
  const pinned =
    pin.value !== "" && (pairingMethod !== "manual" || manualLocked);
  $("#pair").hidden = $("#discover").hidden = pinned;
  $("#paired").hidden = !pinned;
  pin.readOnly = bridge.readOnly = pinned;
  $("#pair").disabled = $("#discover").disabled = !editing || !!pin.value;
  $("#manageTrust").disabled = !editing;
  bridge.disabled = !editing;
  $("#settings").disabled = !(editing || can("unlock") || can("terminal"));
}

function showSettings() {
  const locked = can("locked"),
    online = can("terminal"),
    editing = can("editing");
  $("#settingHost").textContent = locked
    ? "Profile locked"
    : hosted
      ? bridge.value || "No desktop selected"
      : location.host;
  $("#settingUser").textContent = locked
    ? "Unlock to see connection details"
    : user.value.trim() || "No username entered";
  $("#settingMethod").textContent = locked
    ? ""
    : pin.value
      ? {
          qr: "QR pairing",
          first: "Trust on first use",
          manual: "Manual fingerprint",
        }[pairingMethod]
      : "Discover on first connection";
  $("#settingPin").textContent = locked ? "" : pin.value;
  $("#settingStorage").textContent = locked
    ? "Encrypted with WebAuthn"
    : credential
      ? state.storage
      : "Register an SSH credential to save your connection.";
  $("#settingsSave").textContent = $("#save").textContent;
  $("#settingNotice").textContent = "";
  for (const [id, show] of Object.entries({
    changeTrust: editing && !!pin.value,
    settingsEdit: editing,
    settingsUnlock: can("unlock"),
    settingsKey: can("mayCopy") && !!credential?.key,
    settingsSave: can("save"),
    settingsLock: editing && can("lock"),
    settingsDetach: online,
    settingsReset: !online && !!(credential || saved),
  }))
    $("#" + id).hidden = !show;
  settings.showModal();
}
$("#settings").onclick = $("#manageTrust").onclick = showSettings;
settings.querySelector("[data-close]").onclick = () => settings.close();
for (const [name, action] of Object.entries({
  settingsSave: "save",
  settingsKey: "register",
  settingsReset: "reset",
  settingsUnlock: "unlock",
  settingsDetach: "detach",
  settingsLock: "lock",
})) {
  $("#" + name).onclick = () => {
    settings.close();
    if (name === "settingsKey" && !$("aside").hidden) {
      $("#pub").focus();
      return;
    }
    $("#" + action).click();
  };
}
$("#settingsEdit").onclick = () => {
  settings.close();
  user.focus();
};
$("#changeTrust").onclick = () => {
  if (
    !can("editing") ||
    !confirm(
      "Remove the current fingerprint from this tab? Verify its replacement on the desktop. Your saved profile stays unchanged until you encrypt & save.",
    )
  )
    return;
  settings.close();
  pin.value = "";
  $("#existingPublic").value = "";
  manualLocked = false;
  pairingMethod = "manual";
  dispatch("edit");
  render();
  status("Verify the new fingerprint before saving.");
  pin.focus();
};
$("#pair").onclick = pairing.start;
$("#discover").onclick = () => {
  if (!hosted || bridge.reportValidity()) pairing.discover("review");
};

function resetIdle() {
  clearTimeout(idle);
  const epoch = state.epoch;
  if (can("idleTimer"))
    idle = setTimeout(() => dispatch("idle", null, epoch), config.idleMs);
}

function render() {
  state.render($);
  const passkey = usingPasskey();
  $("#sshChoice").hidden = !!credential;
  sshPasskey.disabled = !can("editing");
  $("#hardwareOptions").hidden = passkey;
  $("#syncNotice").hidden = !passkey;
  $("#sshType").textContent = passkey ? "Device passkey" : "Security key";
  if (passkey && !credential) $("#register").textContent = "Set up passkey";
  $("#connectLabel").textContent = credential
    ? "Connect"
    : passkey
      ? "Use existing passkey"
      : "Use existing Titan";
  $("#openSSH").hidden = !!credential;
  $("#existingPublic").disabled = $("#discoverableOnly").disabled =
    !can("editing");
  $("#register").hidden = !!credential && !credential.key;
  if (credential?.resident) $("#label").textContent = "Discoverable · FIDO2";
  if (credential?.resident === false)
    $("#label").textContent = "Registered · FIDO2";
  if (passkey)
    $("#label").textContent = credential?.key
      ? credential.key.startsWith(auth.deviceLine)
        ? "Device-bound"
        : "Sync eligible"
      : "Pollux SSH · WebAuthn";
  trustUI();
  const old = usesTitan(saved);
  $("#unlock").textContent = old
    ? "Unlock with security key"
    : "Unlock with passkey";
  $("#storage").textContent = old
    ? "This profile still uses your Titan. Save it with a device passkey to switch."
    : state.storage;
  if (old) $("#save").textContent = "Switch to device passkey";
  resetIdle();
}

function publicLine(point) {
  const host = new TextEncoder().encode(rpId);
  if (!lean.relay_point(point.length, point[0], host.length))
    throw Error("Invalid SSH registration data.");
  const blob = [...auth.keyHeader, ...point, 0, 0, 0, host.length, ...host];
  return auth.residentLine + base64(blob) + " pollux@" + rpId;
}

// OpenSSH asks for the public key before sending a signature challenge.
// Extract only the key blob and reconstruct the trusted command locally.
// The opaque WebAuthn ID lets a new browser select a non-discoverable
// credential. Only the SSH public blob and this bounded hint are imported.
function withCredentialId(key, id) {
  if (
    !/^[A-Za-z0-9+/]{1,1366}={0,2}$/.test(id) ||
    bytes(id).length > 1023 ||
    base64(bytes(id)) !== id
  )
    throw Error("Invalid Pollux credential ID. Copy the complete public line.");
  return { key: key + " pollux-id=" + id, id, resident: false };
}

function importedKey() {
  const input = $("#existingPublic").value.trim();
  if (!input) return { resident: true, key: "" };
  const match = input.match(
    /(?:^|\s)sk-ecdsa-sha2-nistp256@openssh\.com\s+([A-Za-z0-9+/]{1,600}={0,2})(?:\s|$)/,
  );
  if (!match || input.includes("\n"))
    throw Error("Paste one Pollux SSH public key line from authorized_keys.");
  const point = bytes(match[1]).slice(
    auth.keyHeader.length,
    auth.keyHeader.length + 65,
  );
  const line = publicLine(point);
  if (line !== auth.residentLine + match[1] + " pollux@" + rpId)
    throw Error("Use the public key registered for " + rpId + ".");
  if (/ pollux-(device|passkey)@/.test(input) && !usingPasskey())
    throw Error("Select the device passkey option for this public line.");
  if (input.includes("pollux-id=")) {
    const hint = input.match(/\s+pollux-id=(\S+)$/);
    return withCredentialId(line, hint?.[1] ?? "");
  }
  return { resident: true, key: line };
}

function checkAuthenticator(result, passkey, flags) {
  if ((flags & 5) !== 5 || (flags & 24) === 16)
    throw Error("User verification is required for SSH.");
  if (passkey) {
    if (result.authenticatorAttachment === "cross-platform")
      throw Error("Choose the Pollux SSH passkey on this device.");
    return;
  }
  if (flags & 24)
    throw Error("Choose a physical security key or switch to device passkey.");

  if (result.authenticatorAttachment === "platform")
    throw Error("Choose Security Key and select Pollux SSH on your Titan.");
}

async function enroll(signal) {
  if (!window.PublicKeyCredential)
    throw Error("WebAuthn needs HTTPS or localhost.");
  const selection = { ...auth.registration.authenticatorSelection };
  const passkey = usingPasskey();
  if (passkey) selection.authenticatorAttachment = "platform";
  if (passkey || $("#discoverableOnly").checked) {
    selection.residentKey = "required";
    selection.requireResidentKey = true;
  }
  const result = await navigator.credentials.create({
    signal,
    publicKey: {
      ...auth.registration,
      ...(passkey ? { hints: ["client-device"] } : {}),
      authenticatorSelection: selection,
      timeout: auth.timeout,
      rp: { id: rpId, name: "Pollux" },
      user: { id: random(), name: "Pollux SSH", displayName: "Pollux SSH" },
      challenge: random(),
    },
  });
  const flags = new Uint8Array(result.response.getAuthenticatorData())[32];
  checkAuthenticator(result, passkey, flags);
  const pub = await crypto.subtle.importKey(
    "spki",
    result.response.getPublicKey(),
    auth.algorithm,
    true,
    ["verify"],
  );
  const point = new Uint8Array(await crypto.subtle.exportKey("raw", pub));
  const id = base64(result.rawId),
    key = publicLine(point);
  if (passkey)
    return {
      id,
      key: passkeyLine(key, (flags & 8) === 0),
      resident: true,
      passkey: true,
    };
  // If the browser omits credProps, preserve the ID for recovery as well.
  return result.getClientExtensionResults().credProps?.rk === true
    ? { id, key, resident: true }
    : withCredentialId(key, id);
}

function passkeyComment(bound) {
  return (bound ? "pollux-device@" : "pollux-passkey@") + rpId;
}

function passkeyLine(line, bound) {
  if (!line) return "";
  const blob = line.slice(auth.residentLine.length).split(" ")[0];
  return (
    (bound ? auth.deviceLine : auth.syncedLine) +
    blob +
    " " +
    passkeyComment(bound)
  );
}

async function sign(value, signal) {
  const selected = request.credential;
  // A saved profile takes priority over server hints. Empty lists allow
  // discoverable credentials on older hosts or when explicitly selected.
  const ids = selected.id
    ? [selected.id]
    : selected.passkey || request.discoverableOnly
      ? []
      : (value.ids ?? []);
  const requireUV =
    selected.passkey ||
    !selected.key ||
    selected.resident ||
    selected.key.startsWith(auth.residentLine);
  const result = await navigator.credentials.get({
    signal,
    publicKey: {
      rpId,
      challenge: bytes(value.challenge ?? value),
      hints: selected.passkey ? ["client-device"] : ["security-key"],
      ...(ids.length
        ? {
            allowCredentials: ids.map((id) => ({
              type: "public-key",
              id: bytes(id),
              ...(selected.passkey ? { transports: ["internal"] } : {}),
            })),
          }
        : {}),
      userVerification: requireUV ? "required" : auth.verification,
      timeout: auth.timeout,
    },
  });
  const r = result.response;
  if (requireUV) {
    checkAuthenticator(
      result,
      selected.passkey,
      new Uint8Array(r.authenticatorData)[32],
    );
    if (
      ids.length
        ? !ids.includes(base64(result.rawId))
        : !r.userHandle?.byteLength
    )
      throw Error(
        "Select the Pollux SSH credential registered for this desktop.",
      );
  }
  if (!selected.id && ids.length) selected.resident = false;
  return {
    kind: "assertion",
    id: base64(result.rawId),
    auth: base64(r.authenticatorData),
    client: base64(r.clientDataJSON),
    signature: base64(r.signature),
  };
}

function cleanup() {
  pairing.cancel();
  settings.close();
  for (const id of [
    "settingHost",
    "settingPin",
    "settingMethod",
    "settingUser",
    "settingStorage",
  ])
    $("#" + id).textContent = "";

  launcher?.dispose();
  launcher = null;
  chat?.dispose();
  chat = null;
  session.classList.remove("chat", "deck");
  draft.value = "";
  updateDraft();
  session.classList.remove("focus");
  $("#expand").setAttribute("aria-pressed", "false");
  $("#launchNotice").hidden = true;
  operation?.abort();
  operation = null;
  worker?.terminate();
  worker = request = null;
  term?.dispose();
  term = fit = null;
  $("#terminal").replaceChildren();
  $("#who").textContent = "";
}
function profile() {
  return {
    credential,
    bridge: bridge.value,
    user: user.value.trim(),
    pin: pin.value,
    pairingMethod,
  };
}
function launch(epoch) {
  request = profile();
  if (!request.credential) {
    const imported = importedKey();
    if (usingPasskey()) {
      if (imported.id)
        throw Error(
          "Choose the passkey public line, not a Titan credential ID.",
        );
      imported.passkey = true;
      const bound = $("#existingPublic")
        .value.trim()
        .endsWith(" " + passkeyComment(true));
      imported.key = passkeyLine(imported.key, bound);
    }
    request.credential = imported;
  }
  request.discoverableOnly = $("#discoverableOnly").checked;
  const { rows, cols, ...options } = config.terminal;
  term = new Terminal({
    ...options,
    rows,
    cols,
    fontSize: fontSize(),
  });
  fit = new FitAddon();
  term.loadAddon(fit);
  term.onData((value) => dispatch("input", value, epoch));
  worker = new Worker("./worker.js");
  worker.onerror = () =>
    dispatch("closed", "Unable to start SSH worker.", epoch);
  worker.onmessage = ({ data: { kind, value } }) => {
    if (state.acceptsWorker(kind)) dispatch(kind, value, epoch);
  };
}

function storageUnchanged() {
  if (localStorage.getItem(vaultName) !== saved)
    throw Error("The saved profile changed. Reload before continuing.");
}
function failure(e) {
  if (e.name === "NotAllowedError")
    return "Verification cancelled or unavailable. Check the selected authenticator and try again.";
  if (
    ["OperationError", "SyntaxError", "InvalidCharacterError"].includes(e.name)
  )
    return "Cannot authenticate this profile. Check the key and stored data.";
  return e.message;
}
function begin() {
  operation?.abort();
  operation = new AbortController();
  return operation.signal;
}

// Every asynchronous completion retains its original epoch. Lean rejects
// events belonging to a previous connection or cancelled vault operation.
async function dispatch(event, value, source = state.epoch) {
  const { name, message, epoch } = state.dispatch(event, source);
  const done = (next, data) => dispatch(next, data, epoch);
  if (name === "ignore") return;
  if (message) status(message);
  try {
    switch (name) {
      case "runTool":
        worker.postMessage({ kind: "tool", value });
        return;
      case "showResult":
        launcher?.receive(value);
        return;
      case "transmit":
        worker.postMessage({ kind: "request", value });
        return;
      case "receive":
        chat?.receive(value);
        return;
      case "write":
        $("#launchNotice").hidden = true;
        worker.postMessage({ kind: "input", value });
        return;
      case "display":
        term.write(bytes(value));
        return;
      case "resize":
        session.style.height =
          (window.visualViewport?.height || innerHeight) + "px";
        session.classList.toggle("short", session.clientHeight < 530);
        if (session.matches(".chat,.deck")) return;
        fit.fit();
        worker.postMessage({
          kind: "resize",
          rows: term.rows,
          cols: term.cols,
        });
        return;
      case "showForm":
      case "block":
      case "markEdited":
        break;
      case "wipe":
      case "forget":
        cleanup();
        credential = null;
        sshPasskey.checked = false;
        manualLocked = false;
        pairingMethod = "manual";
        $("#existingPublic").value = "";
        $("#pub").value = user.value = pin.value = bridge.value = "";
        status("");
        if (name === "forget") {
          forgetLegacy();
          localStorage.removeItem(vaultName);
          location.reload();
        }
        break;
      case "restoreLegacy":
      case "restore":
        credential = value.credential;
        for (const old of [
          auth.legacyLine,
          auth.stdioLine,
          auth.socketLine,
          auth.preAppsLine,
        ])
          if (credential.key.startsWith(old))
            credential.key = auth.keyLine + credential.key.slice(old.length);
        bridge.value = value.bridge || "";
        user.value = value.user;
        pin.value = value.pin;
        manualLocked = !!value.pin;
        pairingMethod = ["qr", "first"].includes(value.pairingMethod)
          ? value.pairingMethod
          : "manual";
        $("#pub").value = credential.key;
        status("");
        if (name === "restore" && usesTitan(saved)) return done("edit");
        break;
      case "enroll": {
        render();
        const result = await enroll(begin());
        return done("enrolled", result);
      }
      case "registered":
        credential = value;
        $("#pub").value = credential.key;
        break;
      case "reveal":
        break;
      case "copy":
        await navigator.clipboard.writeText(credential.key);
        if (epoch === state.epoch) $("#copy").textContent = "Copied";
        return;
      case "protect": {
        const data = profile();
        render();
        return done("keyReady", await prepareSave(data, saved, begin()));
      }
      case "openVault":
        if (usesTitan(saved))
          status(
            "Verify with the security key used to save this older profile.",
          );
        render();
        return done("keyReady", await prepareOpen(saved, begin()));
      case "encrypt":
        return done("sealed", await value());
      case "decrypt": {
        const data = await value();
        storageUnchanged();
        return done("decrypted", data);
      }
      case "persist":
        storageUnchanged();
        localStorage.setItem(vaultName, value);
        saved = value;
        forgetLegacy();
        return done("saved");
      case "saved":
        manualLocked = true;
        break;
      case "failed":
        status(
          value +
            (can("locked")
              ? " Profile remains locked."
              : can("credential")
                ? " Profile was not saved."
                : ""),
        );
        break;
      case "launch":
        launch(epoch);
        break;
      case "start":
        worker.postMessage({
          kind: "start",
          user: request.user,
          pin: request.pin,
          key: request.credential.key,
          url: endpoint(request.bridge),
          rows: term.rows,
          cols: term.cols,
        });
        break;
      case "acceptHost":
        break;
      case "sign":
        return done("assertion", await sign(value, begin()));
      case "submit": {
        const { id, ...assertion } = value;
        request.selectedId = id;
        worker.postMessage(assertion);
        break;
      }
      case "attach":
        if (!credential) {
          credential = { ...request.credential, id: request.selectedId };
          $("#pub").value = credential.key;
          $("#existingPublic").value = "";
        }
        manualLocked = true;
        status("");
        $("#who").textContent =
          request.user +
          (value === "conpty" ? " / Windows" : config.sessionLabel);
        render();
        term.open($("#terminal"));
        done("resize");
        launcher = createLauncher(
          (value) => done("tool", value),
          (id) => {
            if (id === "codex" && !chat) {
              chat = createChat((value) => done("request", value));
              chat.start();
            }
            done("resize");
            if (id === "shell") term.focus();
          },
          value === "conpty",
        );
        return;
      case "retryDiscovery":
      case "disconnect":
        if (launcher?.restarting) {
          cleanup();
          status(
            "Pollux restart requested. Wait a moment, then reload and sign in again.",
          );
          break;
        }
        cleanup();
        status(
          value?.includes("unable to authenticate")
            ? "SSH rejected this key. Check the username and authorized_keys entry."
            : value,
        );
        break;
      default:
        throw Error("Unknown controller effect.");
    }
    render();
  } catch (e) {
    if (epoch !== state.epoch) return;
    if (name === "copy" || name === "forget") {
      render();
      status(failure(e));
      return;
    }
    if (
      usingPasskey() &&
      ["enroll", "sign"].includes(name) &&
      ["ConstraintError", "NotSupportedError", "NotAllowedError"].includes(
        e.name,
      )
    )
      return done(
        "failure",
        "Verify with your device screen lock and select Pollux SSH on the same hostname. Check that passkeys are enabled.",
      );
    if (
      name === "enroll" &&
      ["ConstraintError", "NotSupportedError"].includes(e.name)
    )
      return done(
        "failure",
        $("#discoverableOnly").checked
          ? "This key could not create a discoverable credential. Uncheck Use a discoverable credential and try again."
          : "Use a PIN-protected FIDO2 security key that supports ES256.",
      );
    if (["enroll", "sign"].includes(name) && e.name === "NotAllowedError")
      return done(
        "failure",
        "Choose Security Key, insert or tap your Titan, and enter its PIN. Use the same Pollux hostname as setup. For an older discoverable key, select Use a discoverable credential in Security key options.",
      );
    done("failure", failure(e));
  }
}

$("#help").onclick = () => guide.showModal();
$("#close").onclick = () => guide.close();
$("#reset").onclick = () => {
  if (
    confirm(
      "Forget this browser’s profile? Keep a backup of any legacy sign-in before continuing. This does not revoke SSH access.",
    )
  )
    dispatch("forget");
};
for (const id of ["register", "unlock", "lock", "copy"])
  $("#" + id).onclick = () => dispatch(id);
$("#save").onclick = () => {
  if (!form.reportValidity()) return;
  if (!pin.value) return pairing.discover("save");
  dispatch("save");
};
$("#detach").onclick = () => {
  dispatch("detach", "Detached. Reconnect to resume your terminal.");
};
form.oninput = () => {
  dispatch("edit");
  trustUI();
};
form.onsubmit = (e) => {
  e.preventDefault();
  if (!pin.value) return pairing.discover("connect");
  dispatch("connect");
};
const draft = $("#prompt"),
  insert = $("#insert");
function updateDraft() {
  insert.disabled = !draft.value.trim();
}
draft.oninput = updateDraft;
for (const action of ["launch", "resume", "windows", "previous"]) {
  $("#" + action).onclick = async () => {
    if (launcher?.native && action === "windows") return launcher.windows();
    if (action === "launch" || action === "resume" || launcher?.native) {
      const notice = $("#launchNotice"),
        current = launcher;
      notice.hidden = true;
      try {
        await current.invoke(
          action === "launch" ? "tmux.codex" : "tmux." + action,
        );
      } catch (e) {
        if (launcher === current) {
          notice.textContent = e.message;
          notice.hidden = false;
        }
      }
    } else dispatch("input", config.workspace[action]);
    if (!session.matches(".deck,.chat")) term?.focus();
  };
}
for (const command of config.workspace.shortcuts) {
  const button = document.createElement("button");
  button.textContent = command;
  button.onclick = () => {
    draft.setRangeText(
      command,
      draft.selectionStart,
      draft.selectionEnd,
      "end",
    );
    updateDraft();
    draft.focus();
  };
  $("#shortcuts").append(button);
}
insert.onclick = () => {
  if (!can("terminal") || !term) return;
  // A pane may be a shell. Never paste control bytes or submit a draft.
  const text = Array.from(draft.value, (c) =>
    lean.relay_printable(c.codePointAt(0)) ? c : " ",
  ).join("");
  if (!text.trim()) return;
  term.paste(text);
  draft.value = "";
  updateDraft();
  term.focus();
};
$("#expand").onclick = () => {
  $("#expand").setAttribute("aria-pressed", session.classList.toggle("focus"));
  dispatch("resize");
  term?.focus();
};
for (const [label, value] of config.keys) {
  const button = document.createElement("button");
  button.textContent = label;
  button.onpointerdown = (e) => e.preventDefault();
  button.onclick = () => {
    dispatch("input", value);
    term?.focus();
  };
  $("#keys").append(button);
}
for (const event of ["pointerdown", "keydown", "input"])
  document.addEventListener(event, resetIdle);
window.visualViewport?.addEventListener("resize", () => dispatch("resize"));
window.addEventListener("resize", () => dispatch("resize"));
window.addEventListener("pagehide", () => {
  pairing.cancel();
  settings.close();
  dispatch("leave");
});
window.addEventListener("storage", (e) => {
  if (e.key === vaultName || e.key === null) {
    dispatch("invalidated");
    location.reload();
  }
});
try {
  saved = localStorage.getItem(vaultName);
  if (saved !== null) dispatch("ciphertext");
  else {
    const previous = loadLegacy();
    dispatch(previous ? "legacy" : "empty", previous);
  }
} catch {
  dispatch("unavailable");
}

function reviewPairingLink() {
  try {
    pairing.openLink();
  } catch (error) {
    status(error.message);
  }
}
window.addEventListener("hashchange", reviewPairingLink);
reviewPairingLink();
