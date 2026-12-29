// Only this module handles the PRF output. The worker receives the unlocked
// SSH profile, never the local encryption material.
export const vaultName = "relay.profile.v1";
const legacyKeys = ["credential", "user", "pin"];
const encode = (data) => btoa(String.fromCharCode(...new Uint8Array(data)));
const decode = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const utf8 = new TextEncoder();

export function forgetLegacy() {
  for (const name of legacyKeys) localStorage.removeItem(name);
}

export function loadLegacy() {
  const raw = localStorage.getItem("credential");
  if (!raw) return null;
  const credential = JSON.parse(raw);
  if (!credential?.id || !credential.key)
    throw Error("Invalid local registration.");
  return {
    credential,
    user: localStorage.getItem("user") || "",
    pin: localStorage.getItem("pin") || "",
  };
}

function context({ v, id, salt }) {
  return utf8.encode(
    JSON.stringify(["Relay SSH local profile", location.origin, v, id, salt]),
  );
}

async function derive(record, signal) {
  const first = decode(record.salt);
  const id = decode(record.id);
  if (first.length !== 32 || !id.length || id.length > 1023)
    throw Error("Invalid profile metadata.");
  const assertion = await navigator.credentials.get({
    signal,
    publicKey: {
      rpId: location.hostname,
      challenge: random(32),
      allowCredentials: [{ type: "public-key", id }],
      userVerification: "required",
      extensions: { prf: { eval: { first } } },
      timeout: 60000,
    },
  });
  const result = assertion.getClientExtensionResults().prf?.results?.first;
  if (encode(assertion.rawId) !== record.id || result?.byteLength !== 32) {
    throw Error(
      "This credential or browser did not return a WebAuthn PRF result.",
    );
  }
  const secret = new Uint8Array(result);
  try {
    const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, [
      "deriveKey",
    ]);
    return await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: first, info: context(record) },
      key,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } finally {
    secret.fill(0);
  }
}

function params(record) {
  const iv = decode(record.iv);
  if (iv.length !== 12) throw Error("Invalid profile nonce.");
  return {
    name: "AES-GCM",
    iv,
    additionalData: context(record),
    tagLength: 128,
  };
}

export async function seal(profile, signal) {
  const record = {
    v: 1,
    id: profile.credential.id,
    salt: encode(random(32)),
    iv: encode(random(12)),
  };
  const key = await derive(record, signal);
  const plain = utf8.encode(JSON.stringify(profile));
  try {
    record.ciphertext = encode(
      await crypto.subtle.encrypt(params(record), key, plain),
    );
    return JSON.stringify(record);
  } finally {
    plain.fill(0);
  }
}

export async function unseal(raw, signal) {
  const record = JSON.parse(raw);
  if (
    record?.v !== 1 ||
    !["id", "salt", "iv", "ciphertext"].every(
      (k) => typeof record[k] === "string",
    )
  ) {
    throw Error("Invalid or unsupported profile format.");
  }
  const key = await derive(record, signal);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(params(record), key, decode(record.ciphertext)),
  );
  try {
    const profile = JSON.parse(new TextDecoder().decode(plain));
    if (
      profile.credential?.id !== record.id ||
      typeof profile.credential.key !== "string" ||
      typeof profile.user !== "string" ||
      typeof profile.pin !== "string"
    )
      throw Error("Invalid profile.");
    return profile;
  } finally {
    plain.fill(0);
  }
}
