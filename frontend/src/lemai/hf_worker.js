// Dedicated Web Worker for running custom in-browser Hugging Face ONNX models
// (Qwen 2.5, Qwen 3, DeepSeek-R1-Distill-Qwen, SmolLM2, Llama 3.2, etc.) via Transformers.js v3.
// Loads @huggingface/transformers lazily from CDN only when the user selects an in-browser HF model.
// Larger models are handed to WebLLM (webllm_engine.js) behind the same messages.

import { BROWSER_MODEL_PRESETS } from "./custom_models.js";
import { loadWebLlm, unloadWebLlm, stopWebLlm, generateWebLlm } from "./webllm_engine.js";

const HF_CDN_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1";

let tf = null;
let generator = null;
let loadedKey = "";
let activeBackend = "wasm";
let stoppingCriteria = null;
let stopRequested = false;
let useWebLlm = false;

async function ensureTransformers() {
  if (tf) return tf;
  tf = await import(/* @vite-ignore */ HF_CDN_URL);
  if (tf.env) {
    tf.env.allowLocalModels = false;
    tf.env.useBrowserCache = true;
  }
  return tf;
}

// Above this download size the CPU (WASM) build can't fit in the browser's 32-bit memory.
const MAX_CPU_FALLBACK_MB = 800;

function sizeInMb(label) {
  const m = /([\d.]+)\s*(GB|MB)/i.exec(label || "");
  return m ? Number(m[1]) * (m[2].toUpperCase() === "GB" ? 1024 : 1) : 0;
}

async function detectWebGpu() {
  try {
    if (typeof navigator === "undefined" || !navigator.gpu) return false;
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    return Boolean(adapter);
  } catch {
    return false;
  }
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};

  if (msg.type === "stop") {
    stopRequested = true;
    stoppingCriteria?.interrupt?.();
    if (useWebLlm) stopWebLlm();
    return;
  }

  if (msg.type === "load") {
    const { id, repoId, dtype = "q4", sizeLabel } = msg;
    const key = `${repoId}::${dtype}`;
    const mlcId = BROWSER_MODEL_PRESETS.find((p) => p.repoId === repoId)?.mlcId;
    useWebLlm = Boolean(mlcId);
    try {
      if (mlcId) {
        await generator?.dispose?.();
        generator = null;
        loadedKey = "";
        await loadWebLlm(mlcId, (progress) => {
          self.postMessage({ type: "progress", id, loaded: Math.round(progress * 100), total: 100, phase: "Loading" });
        });
        self.postMessage({ type: "loaded", id, backend: "webgpu" });
        return;
      }
      await unloadWebLlm();

      if (generator && loadedKey === key) {
        self.postMessage({ type: "loaded", id, backend: activeBackend });
        return;
      }

      if (generator?.dispose) {
        try {
          await generator.dispose();
        } catch {
          /* ignore */
        }
      }
      generator = null;
      loadedKey = "";

      self.postMessage({
        type: "progress",
        id,
        loaded: 0,
        total: 100,
        phase: "Initializing Transformers.js runtime...",
      });

      const lib = await ensureTransformers();
      const hasWebGpu = await detectWebGpu();

      const fileTotals = new Map();
      const fileLoaded = new Map();

      const progress_callback = (info) => {
        if (!info) return;
        const fileKey = info.file || "model";
        if (typeof info.total === "number" && info.total > 0) {
          fileTotals.set(fileKey, info.total);
        }
        if (typeof info.loaded === "number" && info.loaded >= 0) {
          fileLoaded.set(fileKey, info.loaded);
        }
        let sumTotal = 0;
        let sumLoaded = 0;
        for (const [k, tot] of fileTotals.entries()) {
          sumTotal += tot;
          sumLoaded += Math.min(tot, fileLoaded.get(k) || 0);
        }
        if (sumTotal > 0) {
          self.postMessage({
            type: "progress",
            id,
            loaded: sumLoaded,
            total: sumTotal,
            phase: info.status || "downloading",
          });
        } else if (typeof info.progress === "number") {
          self.postMessage({
            type: "progress",
            id,
            loaded: Math.round(info.progress),
            total: 100,
            phase: info.status || "downloading",
          });
        }
      };

      let chosenBackend = hasWebGpu ? "webgpu" : "wasm";
      try {
        generator = await lib.pipeline("text-generation", repoId, {
          device: chosenBackend,
          dtype,
          progress_callback,
        });
      } catch (primaryErr) {
        console.error(`[LemAI] ${chosenBackend} load failed for ${repoId} (${dtype})`, primaryErr);
        const gpuError = String(primaryErr?.message || primaryErr);
        if (chosenBackend === "webgpu" && sizeInMb(sizeLabel) <= MAX_CPU_FALLBACK_MB) {
          chosenBackend = "wasm";
          self.postMessage({
            type: "progress",
            id,
            loaded: 10,
            total: 100,
            phase: "WebGPU fallback → loading on CPU (WASM)...",
          });
          try {
            generator = await lib.pipeline("text-generation", repoId, {
              device: "wasm",
              dtype: dtype === "q4f16" ? "q4" : dtype,
              progress_callback,
            });
          } catch (cpuErr) {
            throw new Error(`GPU: ${gpuError} | CPU: ${cpuErr?.message || cpuErr}`);
          }
        } else if (chosenBackend === "webgpu") {
          throw new Error(`GPU: ${gpuError}`);
        } else {
          throw primaryErr;
        }
      }

      activeBackend = chosenBackend;
      loadedKey = key;
      self.postMessage({ type: "loaded", id, backend: activeBackend });
    } catch (err) {
      self.postMessage({
        type: "error",
        id,
        message: String(err?.message || err || "Failed to load Hugging Face model"),
      });
    }
    return;
  }

  if (msg.type === "generate") {
    const { reqId, messages = [], params = {} } = msg;
    if (useWebLlm) {
      stopRequested = false;
      const t0 = performance.now();
      const rate = (n) => n / Math.max(0.001, (performance.now() - t0) / 1000);
      try {
        const { text, tokens } = await generateWebLlm(messages, params, (soFar, n) => {
          self.postMessage({ type: "token", reqId, text: soFar.trimStart(), tokens: n, tokPerSec: rate(n) });
        });
        self.postMessage({ type: "done", reqId, text: text.trim(), stopped: stopRequested, tokens, tokPerSec: rate(tokens) });
      } catch (err) {
        self.postMessage({ type: "error", reqId, message: String(err?.message || err || "Generation failed") });
      }
      return;
    }
    if (!generator || !tf) {
      self.postMessage({ type: "error", reqId, message: "Model not loaded yet." });
      return;
    }

    stopRequested = false;
    stoppingCriteria = new tf.InterruptableStoppingCriteria();

    try {
      const maxNewTokens = Math.max(64, Math.min(1024, Number(params.maxTokens ?? 384)));
      const temperature = Math.max(0.05, Number(params.temperature ?? 0.6));
      const topP = Number(params.topP ?? 0.92);

      let fullText = "";
      let tokens = 0;
      const t0 = performance.now();

      const streamer = new tf.TextStreamer(generator.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (chunk) => {
          if (stopRequested || !chunk) return;
          fullText += chunk;
          tokens += 1;
          const elapsed = Math.max(0.001, (performance.now() - t0) / 1000);
          self.postMessage({
            type: "token",
            reqId,
            text: fullText.trimStart(),
            tokens,
            tokPerSec: tokens / elapsed,
          });
        },
      });

      const output = await generator(messages, {
        max_new_tokens: maxNewTokens,
        do_sample: temperature > 0.1,
        temperature,
        top_p: topP,
        streamer,
        stopping_criteria: stoppingCriteria,
      });

      if (!fullText && Array.isArray(output) && output[0]?.generated_text) {
        const gen = output[0].generated_text;
        if (Array.isArray(gen)) {
          const last = gen[gen.length - 1];
          fullText = typeof last?.content === "string" ? last.content : "";
        } else if (typeof gen === "string") {
          fullText = gen;
        }
      }

      const elapsed = Math.max(0.001, (performance.now() - t0) / 1000);
      self.postMessage({
        type: "done",
        reqId,
        text: fullText.trim(),
        stopped: stopRequested,
        tokens,
        tokPerSec: tokens / elapsed,
      });
    } catch (err) {
      self.postMessage({
        type: "error",
        reqId,
        message: String(err?.message || err || "Generation failed"),
      });
    } finally {
      stoppingCriteria = null;
    }
  }
};
