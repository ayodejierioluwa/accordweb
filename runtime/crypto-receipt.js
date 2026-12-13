/**
 * Web Crypto verifiable receipt utilities (ECDSA P-256 + SHA-256).
 * Works cleanly in modern browsers and Node >= 20 via globalThis.crypto.subtle.
 */

const textEncoder = new TextEncoder();

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalJson(item)).join(",") + "]";
  }
  const keys = Object.keys(value).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", textEncoder.encode(text));
  return bytesToHex(new Uint8Array(digest));
}

export async function generateSigningKeyPair() {
  return globalThis.crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
}

export async function signAccordReceipt(payload, keyPair = null) {
  const keys = keyPair || (await generateSigningKeyPair());
  const canonical = canonicalJson(payload);
  const payloadHash = await sha256Hex(canonical);
  const sigBuf = await globalThis.crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keys.privateKey,
    textEncoder.encode(canonical),
  );
  const publicKeyJwk = await globalThis.crypto.subtle.exportKey("jwk", keys.publicKey);
  return {
    receipt_id: `acc_${payloadHash.slice(0, 12)}`,
    issued_at: new Date().toISOString(),
    algorithm: "ECDSA-P256-SHA256",
    sha256: payloadHash,
    signature_b64: bytesToBase64(new Uint8Array(sigBuf)),
    public_key_jwk: publicKeyJwk,
    payload,
  };
}

export async function verifyAccordReceipt(receipt) {
  if (!receipt || !receipt.payload || !receipt.public_key_jwk || !receipt.signature_b64 || !receipt.sha256) {
    return { valid: false, digestMatch: false, signatureMatch: false, reason: "Incomplete receipt structure." };
  }
  try {
    const canonical = canonicalJson(receipt.payload);
    const recomputedHash = await sha256Hex(canonical);
    const digestMatch = recomputedHash === receipt.sha256;
    const publicKey = await globalThis.crypto.subtle.importKey(
      "jwk",
      receipt.public_key_jwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const sigBytes = base64ToBytes(receipt.signature_b64);
    const signatureMatch = await globalThis.crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      sigBytes,
      textEncoder.encode(canonical),
    );
    const valid = Boolean(digestMatch && signatureMatch);
    return {
      valid,
      digestMatch,
      signatureMatch,
      recomputedHash,
      reason: valid ? "SHA-256 digest and ECDSA P-256 signature verified." : "Receipt integrity check failed.",
    };
  } catch (err) {
    return {
      valid: false,
      digestMatch: false,
      signatureMatch: false,
      reason: `Verification error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
