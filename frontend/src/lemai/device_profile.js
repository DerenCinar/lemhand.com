// Smart model detection: inspects device specs (RAM, CPU cores, WebGPU, mobile) and
// rates / recommends which LemAI or in-browser open models will run best on this device.

// Rough "capability" ranking used to pick the strongest model that still fits the device.
const MODEL_POWER = {
  "lemai-1-5-mini": 2,
  "lemai-1-5-core": 3,
  "lemai-2-0-pro": 4,
  "lemai-3-0-pro": 5,
  "HuggingFaceTB/SmolLM2-360M-Instruct": 4,
  "onnx-community/Qwen2.5-0.5B-Instruct": 6,
  "onnx-community/Qwen3-0.6B-ONNX": 6.5,
  "onnx-community/Llama-3.2-1B-Instruct-q4f16": 7.5,
  "onnx-community/Qwen2.5-1.5B-Instruct": 8,
  "onnx-community/DeepSeek-R1-Distill-Qwen-1.5B-ONNX": 8.5,
};

// Approximate memory budget (MB) the browser can comfortably dedicate to a model.
const TIER_BUDGET_MB = { high: 2200, mid: 900, low: 220 };

export const TIER_LABELS = {
  high: "High performance",
  mid: "Balanced",
  low: "Lightweight",
};

function isMobileDevice() {
  try {
    const ua = navigator.userAgent || "";
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
    return Boolean(window.matchMedia?.("(pointer: coarse)")?.matches && Math.min(screen.width, screen.height) < 820);
  } catch {
    return false;
  }
}

async function probeWebGpu() {
  const out = { available: false, fallback: false, f16: false, maxBufferMB: 0, name: "" };
  try {
    if (typeof navigator === "undefined" || !navigator.gpu) return out;
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return out;
    out.available = true;
    out.fallback = Boolean(adapter.isFallbackAdapter);
    out.f16 = Boolean(adapter.features?.has?.("shader-f16"));
    out.maxBufferMB = Math.round(Number(adapter.limits?.maxBufferSize || 0) / 1048576);
    let info = adapter.info;
    if (!info && typeof adapter.requestAdapterInfo === "function") {
      try {
        info = await adapter.requestAdapterInfo();
      } catch {
        info = null;
      }
    }
    out.name = [info?.vendor, info?.architecture].filter(Boolean).join(" ").trim();
  } catch {
    /* WebGPU unavailable */
  }
  return out;
}

export async function detectDeviceProfile() {
  const cores = Number(navigator.hardwareConcurrency || 0);
  const ramGB = Number(navigator.deviceMemory || 0); // Chromium caps this at 8; undefined elsewhere
  const mobile = isMobileDevice();
  const saveData = Boolean(navigator.connection?.saveData);
  const gpu = await probeWebGpu();

  let tier;
  const realGpu = gpu.available && !gpu.fallback;
  const ramKnown = ramGB > 0;
  if (mobile || !realGpu || (ramKnown && ramGB < 4) || (cores > 0 && cores < 4)) {
    tier = "low";
  } else if ((!ramKnown || ramGB >= 8) && cores >= 8 && gpu.maxBufferMB >= 1024) {
    tier = "high";
  } else {
    tier = "mid";
  }
  // WebGPU-capable phones/tablets and slow-data mode never go above "balanced"
  if ((mobile || saveData) && tier === "high") tier = "mid";

  const reasons = [];
  if (!gpu.available) reasons.push("No WebGPU — in-browser models run on CPU only");
  else if (gpu.fallback) reasons.push("Software GPU detected — GPU acceleration unavailable");
  if (mobile) reasons.push("Mobile device");
  if (ramKnown && ramGB < 4) reasons.push("Under 4 GB memory");

  return {
    tier,
    tierLabel: TIER_LABELS[tier],
    cores,
    ramGB,
    ramCapped: ramGB >= 8,
    mobile,
    saveData,
    webgpu: gpu.available && !gpu.fallback,
    f16: gpu.f16,
    gpuName: gpu.name,
    maxBufferMB: gpu.maxBufferMB,
    reasons,
  };
}

function parseSizeMB(sizeLabel) {
  const m = String(sizeLabel || "").match(/([\d.]+)\s*(GB|MB)/i);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  return /GB/i.test(m[2]) ? n * 1000 : n;
}

/**
 * Rates how well a model fits this device.
 * model: { id?, repoId?, sizeLabel, provider?, dtype? }
 * returns { level: 'great' | 'ok' | 'heavy', label, note }
 */
export function rateModelForDevice(profile, model) {
  if (!profile) return { level: "ok", label: "", note: "" };
  const isHf = model.provider === "hf-browser" || Boolean(model.repoId && !model.id?.startsWith("lemai"));
  const sizeMB = parseSizeMB(model.sizeLabel);
  const need = sizeMB * 1.5;
  const budget = TIER_BUDGET_MB[profile.tier];

  let level = need <= budget * 0.7 ? "great" : need <= budget ? "ok" : "heavy";
  let note = "";

  if (isHf && !profile.webgpu) {
    level = sizeMB <= 250 ? "ok" : "heavy";
    note = "No GPU acceleration — will run slowly on CPU";
  } else if (isHf && /f16/i.test(model.dtype || "") && !profile.f16 && level === "great") {
    level = "ok";
    note = "GPU lacks fp16 support — may be slower";
  }

  const label = level === "great" ? "Runs great" : level === "ok" ? "Should run okay" : "May be too heavy";
  return { level, label, note };
}

export function getModelPower(model) {
  return MODEL_POWER[model.repoId] ?? MODEL_POWER[model.id] ?? 1;
}

/** Picks the most capable candidate that still runs well. Returns its key (repoId or id). */
export function pickRecommendedModel(profile, candidates) {
  if (!profile || !candidates?.length) return null;
  const scored = candidates.map((m) => ({
    key: m.repoId && !String(m.id || "").startsWith("lemai") ? m.repoId : m.id,
    level: rateModelForDevice(profile, m).level,
    power: getModelPower(m),
  }));
  const pool = scored.some((s) => s.level === "great")
    ? scored.filter((s) => s.level === "great")
    : scored.filter((s) => s.level === "ok");
  const list = pool.length ? pool : scored;
  list.sort((a, b) => b.power - a.power);
  return list[0].key;
}
