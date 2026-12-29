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
let credential = JSON.parse(localStorage.getItem("credential"));
let worker,
  term,
  fit,
  active = false;
user.value = localStorage.user || "";
pin.value = localStorage.pin || "";
$("#help").onclick = () => guide.showModal();
$("#close").onclick = () => guide.close();
$("#reset").onclick = () => {
  if (
    confirm("Forget the local key handle? You will need to register again.")
  ) {
    localStorage.removeItem("credential");
    location.reload();
  }
};
function registered(show) {
  $("#label").textContent = "Registered · WebAuthn";
  register.textContent = "Public key";
  $("#pub").value = credential.key;
  $("aside").hidden = !show;
  connect.disabled = false;
}
if (credential) registered(false);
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
          name: user.value || "desktop",
          displayName: "Relay SSH",
        },
        challenge: random(),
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
    localStorage.credential = JSON.stringify(entry);
    credential = entry;
    registered(true);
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
  if (!credential || worker) return;
  localStorage.user = user.value.trim();
  localStorage.pin = pin.value;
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
  w.onerror = () => disconnect("Unable to start SSH worker.");
  w.onmessage = async ({ data: { kind, value } }) => {
    if (w !== worker) return;
    switch (kind) {
      case "ready":
        w.postMessage({
          kind: "start",
          key: credential.key,
          user: localStorage.user,
          pin: pin.value,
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
        $("#who").textContent = localStorage.user + " / tmux · relay";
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
