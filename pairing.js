import jsQR from "jsqr";
const $ = (s) => document.querySelector(s);
const fingerprint = /^SHA256:[a-zA-Z0-9+/]{43}$/;
const hostname =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

const marker = "#pollux-v1=";
const pagesURL = "https://vbprojects.github.io/Pollux/";

export function parseCode(text) {
  if (text.length > 3072) throw Error("Pairing code too long.");
  let data, base;
  try {
    if (text.startsWith("pollux:v1:")) {
      if (text.length <= 2048) data = JSON.parse(text.slice(10));
    } else {
      const index = text.indexOf(marker);
      if (index < 0) throw Error();
      base = text.slice(0, index);
      const encoded = text.slice(index + marker.length);
      if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw Error();
      const raw = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
      if (raw.length > 2038) throw Error();
      data = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(
          Uint8Array.from(raw, (c) => c.charCodeAt(0)),
        ),
      );
    }
  } catch {
    throw Error("Expected a Pollux desktop QR code.");
  }
  if (
    !data ||
    ![
      "host,pin,user",
      "host,pin,public,user",
      "host,id,pin,public,user",
      "host,passkey,pin,public,user",
    ].includes(Object.keys(data).sort().join()) ||
    ("passkey" in Object(data) && !["1", "device"].includes(data.passkey)) ||
    ("id" in Object(data) &&
      (typeof data.id !== "string" ||
        !/^[A-Za-z0-9+/]{1,1364}={0,2}$/.test(data.id))) ||
    ("public" in Object(data) &&
      (typeof data.public !== "string" ||
        !/^[A-Za-z0-9+/]{1,600}={0,2}$/.test(data.public))) ||
    typeof data.host !== "string" ||
    !hostname.test(data.host) ||
    typeof data.pin !== "string" ||
    !fingerprint.test(data.pin) ||
    typeof data.user !== "string" ||
    data.user.length > 128 ||
    !data.user.trim() ||
    data.user.trim() !== data.user ||
    /[\p{Cc}\p{Cf}]/u.test(data.user)
  )
    throw Error("Invalid Pollux pairing details.");
  if (base !== undefined) {
    const expected =
      data.host === "localhost"
        ? "http://localhost:8791/"
        : "https://" + data.host + "/";
    if (base !== expected && !(base === pagesURL && data.host !== "localhost"))
      throw Error("Pairing link does not match this desktop.");
  }
  return data;
}

function decode(image, w, h) {
  const canvas = document.createElement("canvas"),
    ctx = canvas.getContext("2d");
  const scale = Math.min(1, 1100 / Math.max(w, h));
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(frame.data, frame.width, frame.height)?.data;
}

export function createPairing({ hosted, editable, endpoint, accept }) {
  const review = $("#review"),
    scan = $("#pairPage"),
    video = $("#camera"),
    file = $("#qrFile"),
    note = $("#scanStatus");
  let probe,
    stream,
    timer,
    generation = 0;
  const stop = () => {
    generation++;
    probe?.terminate();
    probe = null;
    clearTimeout(timer);
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    video.srcObject = null;
    video.hidden = true;
    file.value = "";
    $("#trust").onclick = null;
  };
  function cancel() {
    stop();
    review.close();
    scan.close();
    for (const id of [
      "trustHost",
      "trustPin",
      "trustUser",
      "trustNote",
      "scanStatus",
    ])
      $("#" + id).textContent = "";
  }
  for (const dialog of [review, scan]) {
    dialog.oncancel = cancel;
    for (const btn of dialog.querySelectorAll("[data-close]"))
      btn.onclick = cancel;
  }
  function display(data, method, next) {
    if (!editable() || !fingerprint.test(data.pin)) return;
    cancel();
    $("#reviewTitle").textContent =
      method === "qr" ? "Confirm QR pairing" : "Trust this desktop?";
    $("#trustNote").textContent =
      method === "qr"
        ? "Check that these details match the code shown on your desktop."
        : "Compare this fingerprint with the one on your desktop. A first connection can be intercepted. Cancel if you are unsure.";
    if (data.public)
      $("#trustNote").textContent += " Includes your OpenSSH public key.";
    $("#candidate").hidden = false;
    $("#trustHost").textContent = data.host;
    $("#trustUser").textContent = data.user;
    $("#trustPin").textContent = data.pin;
    const trust = $("#trust");
    trust.hidden = false;
    trust.textContent =
      next === "connect"
        ? "Trust & connect"
        : next === "save"
          ? "Trust & save"
          : "Trust this desktop";
    trust.onclick = () => {
      if (!editable()) return cancel();
      cancel();
      accept(data, method, next);
    };
    review.showModal();
  }
  function discover(next) {
    if (!editable() || $("#pin").value) return;
    const host = hosted ? $("#bridge").value : location.hostname;
    if (!hostname.test(host)) {
      $("#bridge").focus();
      return;
    }
    const user = $("#user").value.trim();
    cancel();
    $("#reviewTitle").textContent = "Checking desktop";
    $("#trustNote").textContent =
      "Requesting the public host key from " + host + "…";
    $("#candidate").hidden = $("#trust").hidden = true;
    review.showModal();
    const task = new Worker("./worker.js");
    probe = task;
    function fail() {
      if (probe !== task) return;
      stop();
      $("#reviewTitle").textContent = "Discovery failed";
      $("#trustNote").textContent =
        "Check that Pollux and SSH are running on the desktop and the address is correct.";
    }
    timer = setTimeout(fail, 26000);
    task.onerror = fail;
    task.onmessage = ({ data: { kind, value } }) => {
      if (task !== probe || !review.open) return;
      if (kind === "ready")
        task.postMessage({ kind: "discover", url: endpoint(host) });
      else if (kind === "candidate" && fingerprint.test(value))
        display({ host, user, pin: value }, "first", next);
      else fail();
    };
  }
  function scanned(text) {
    const data = parseCode(text);
    if (!hosted && data.host !== location.hostname)
      throw Error(
        "This code is for another hostname. Open that desktop’s Pollux site first.",
      );
    if (hosted && data.host === "localhost")
      throw Error("Generate a QR code with your private bridge hostname.");
    display(data, "qr");
  }
  async function start() {
    if (!editable() || $("#pin").value) return;
    cancel();
    scan.showModal();
    note.textContent = "Waiting for camera access…";
    const id = generation;
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (id !== generation) {
        camera.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = camera;
      video.srcObject = stream;
      video.hidden = false;
      await video.play();
      if (id !== generation) return;
      note.textContent = "Center the QR code in the frame.";
      const check = () => {
        if (generation !== id) return;
        try {
          if (video.readyState >= 2) {
            const text = decode(video, video.videoWidth, video.videoHeight);
            if (text) {
              scanned(text);
              return;
            }
          }
        } catch (e) {
          note.textContent = e.message;
        }
        timer = setTimeout(check, 220);
      };
      check();
    } catch {
      if (generation !== id) return;
      stop();
      note.textContent = "Camera unavailable. Choose a QR image instead.";
    }
  }
  $("#chooseImage").onclick = () => file.click();
  file.onchange = async () => {
    const image = file.files[0];
    if (!image) return;
    stop();
    const id = generation;
    let bitmap;
    try {
      if (
        image.size > 8 * 1024 * 1024 ||
        !["image/png", "image/jpeg", "image/webp"].includes(image.type)
      )
        throw Error("Use a PNG, JPEG or WebP image under 8 MB.");
      bitmap = await createImageBitmap(image);
      if (generation !== id) return;
      const text = decode(bitmap, bitmap.width, bitmap.height);
      if (!text) throw Error("No QR code found. Try a clearer image.");
      scanned(text);
    } catch (e) {
      if (generation === id) note.textContent = e.message;
    } finally {
      bitmap?.close();
    }
  };
  function openLink() {
    if (!location.hash.startsWith(marker)) return;
    const link = location.href;
    history.replaceState(
      history.state,
      "",
      location.pathname + location.search,
    );
    if (editable()) scanned(link);
  }
  return { start, discover, cancel, openLink };
}
