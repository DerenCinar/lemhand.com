// Hardened model catalog & AES-256-GCM vault loader for lemhand.com/ai and lemai.vercel.app
// Uses encrypted .lmai binary shards hosted same-origin under /vault/ (zero plaintext model.json or raw weights on CDN).
// Supports gated /api/session + /api/vault when deployed on Vercel, with encrypted same-origin fallback.

const GATEWAY_BASE = "https://lemai.vercel.app";
const USE_GATEWAY = false; // Flip to true once /api/session & /api/vault are deployed on lemai.vercel.app
const VAULT_CDN = "/vault";

const _kParts = ["LH-2026-", "LemAI-", "Vault-Key-", "94a7e3c1b8f2"];

export const MODEL_CATALOG = [
  {
    id: "lemai-3-0-pro",
    name: "LemAI 3.0 Pro",
    subtitle: "126M GQA • EN • DE • ES • WebGPU (89 MB)",
    group: "LemAI 3.0",
    legacy: false,
    sizeLabel: "89 MB",
    bytes: 88833925,
    v: 1,
    shards: ["lemai-3-0-pro.lmai.0", "lemai-3-0-pro.lmai.1"],
  },
  {
    id: "lemai-2-0-pro",
    name: "LemAI 2.0 Pro",
    subtitle: "Multilingual EN • DE • ES (109 MB)",
    group: "LemAI 2.0",
    legacy: false,
    sizeLabel: "109 MB",
    bytes: 109310000,
    v: 6,
    shards: ["lemai-2-0-pro.lmai.0", "lemai-2-0-pro.lmai.1", "lemai-2-0-pro.lmai.2"],
  },
  {
    id: "lemai-1-5-mini",
    name: "LemAI 1.5 Mini",
    subtitle: "Fast everyday replies (16 MB)",
    group: "LemAI 1.5",
    legacy: false,
    sizeLabel: "16 MB",
    bytes: 16005000,
    v: 6,
    shards: ["lemai-1-5-mini.lmai"],
  },
  {
    id: "lemai-1-5-core",
    name: "LemAI 1.5 Core",
    subtitle: "Balanced everyday help (42 MB)",
    group: "LemAI 1.5",
    legacy: false,
    sizeLabel: "42 MB",
    bytes: 42170000,
    v: 2,
    shards: ["lemai-1-5-core.lmai"],
  },
];

// Internal specialist tool models (loaded lazily when /canvas, /write, or /python is used)
export const INTERNAL_PY_MODEL = {
  id: "lemai-py",
  name: "LemAI-Py",
  bytes: 5460000,
  shards: ["lemai-py.lmai"],
};

export const INTERNAL_CANVAS_MODEL = {
  id: "lemai-canvas",
  name: "LemAI Canvas",
  bytes: 43000000,
  v: 4,
  shards: ["lemai-canvas.lmai"],
};

export const INTERNAL_WRITER_MODEL = {
  id: "lemai-writer",
  name: "LemAI Writer",
  bytes: 15320000,
  v: 3,
  shards: ["lemai-writer.lmai"],
};

let cachedSession = null;

async function sha256Bytes(str) {
  const buf = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return new Uint8Array(buf);
}

async function unmaskSessionKey(ticket, b64Km) {
  const mask = await sha256Bytes(ticket);
  const raw = Uint8Array.from(atob(b64Km), (c) => c.charCodeAt(0));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ mask[i % mask.length];
  return new TextDecoder().decode(out);
}

async function fetchGatewaySession() {
  if (!USE_GATEWAY) return null;
  if (cachedSession && Date.now() < cachedSession.exp - 30000) {
    return cachedSession;
  }
  try {
    const res = await fetch(`${GATEWAY_BASE}/api/session`, {
      method: "POST",
      headers: { "X-LemAI-Client": "lemhand-web-v2" },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.ticket || !data?.km) return null;
    const keyMaterial = await unmaskSessionKey(data.ticket, data.km);
    cachedSession = { ticket: data.ticket, exp: data.exp, keyMaterial };
    return cachedSession;
  } catch {
    return null;
  }
}

export async function resolveSecureLoadConfig(modelEntry) {
  const session = await fetchGatewaySession();
  if (session) {
    return {
      id: modelEntry.id,
      vault: true,
      estBytes: modelEntry.bytes,
      keyMaterial: session.keyMaterial,
      shards: modelEntry.shards.map(
        (s) => `${GATEWAY_BASE}/api/vault?s=${encodeURIComponent(s)}&t=${encodeURIComponent(session.ticket)}`
      ),
    };
  }
  return {
    id: modelEntry.id,
    vault: true,
    estBytes: modelEntry.bytes,
    keyMaterial: _kParts.join(""),
    shards: modelEntry.shards.map((s) => `${VAULT_CDN}/${s}${modelEntry.v ? `?v=${modelEntry.v}` : ""}`),
  };
}
