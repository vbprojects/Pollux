// Only this module handles the PRF output. The worker receives the unlocked
// SSH profile, never the local encryption material.
import { config, lean } from "./frontend/bridge.js";
const policy = config.vault;
export const vaultName = policy.name;
const legacyKeys = policy.legacy;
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
    JSON.stringify([policy.domain, location.origin, v, id, salt]),
  );
}

async function derive(record, signal, usage) {
  const first = decode(record.salt);
  const id = decode(record.id);
  if (!lean.relay_metadata(id.length, first.length, decode(record.iv).length))
    throw Error("Invalid profile metadata.");
  const assertion = await navigator.credentials.get({
    signal,
    publicKey: {
      rpId: location.hostname,
      challenge: random(config.auth.challengeBytes),
      allowCredentials: [{ type: "public-key", id }],
      userVerification: policy.verification,
      extensions: { prf: { eval: { first } } },
      timeout: config.auth.timeout,
    },
  });
  const result = assertion.getClientExtensionResults().prf?.results?.first;
  if (
    !lean.relay_prf(
      encode(assertion.rawId) === record.id,
      result?.byteLength ?? 0,
    )
  ) {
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
      { ...policy.hkdf, salt: first, info: context(record) },
      key,
      policy.cipher,
      false,
      [usage],
    );
  } finally {
    secret.fill(0);
  }
}

function params(record) {
  const iv = decode(record.iv);
  return {
    name: policy.cipher.name,
    iv,
    additionalData: context(record),
    tagLength: policy.tagBits,
  };
}

export async function prepareSave(profile, signal) {
  const record = {
    v: policy.version,
    id: profile.credential.id,
    salt: encode(random(policy.saltBytes)),
    iv: encode(random(policy.ivBytes)),
  };
  const key = await derive(record, signal, "encrypt");
  return () => encrypt(profile, record, key);
}

async function encrypt(profile, record, key) {
  const plain = utf8.encode(JSON.stringify(profile));
  try {
    if (!lean.relay_record(true, true, plain.length + policy.tagBits / 8))
      throw Error("Profile exceeds the encrypted storage limit.");
    record.ciphertext = encode(
      await crypto.subtle.encrypt(params(record), key, plain),
    );
    return JSON.stringify(record);
  } finally {
    plain.fill(0);
  }
}

export async function prepareOpen(raw, signal) {
  const record = JSON.parse(raw);
  if (
    !lean.relay_record(
      record?.v === policy.version,
      ["id", "salt", "iv", "ciphertext"].every(
        (k) => typeof record?.[k] === "string",
      ),
      typeof record?.ciphertext === "string"
        ? decode(record.ciphertext).length
        : 0,
    )
  ) {
    throw Error("Invalid or unsupported profile format.");
  }
  const key = await derive(record, signal, "decrypt");
  return () => decrypt(record, key);
}

async function decrypt(record, key) {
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
