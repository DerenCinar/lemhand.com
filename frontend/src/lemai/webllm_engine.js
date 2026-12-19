// WebLLM (MLC) engine for larger in-browser models. It streams weight shards
// straight into GPU memory, so model size isn't capped by the 32-bit WASM heap
// that Transformers.js / ONNX Runtime has to load through.

const WEBLLM_URL = "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm";

let engine = null;
let loadedId = "";

export async function unloadWebLlm() {
  const old = engine;
  engine = null;
  loadedId = "";
  try {
    await old?.unload();
  } catch {
    /* ignore */
  }
}

export async function loadWebLlm(mlcId, onProgress) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("WebGPU is not available, and this model needs a GPU.");
  // GPUs without 16-bit shader support use the 32-bit math build of the same weights.
  const id = adapter.features.has("shader-f16") ? mlcId : mlcId.replace("q4f16_1", "q4f32_1");
  if (engine && loadedId === id) return;

  await unloadWebLlm();
  const webllm = await import(/* @vite-ignore */ WEBLLM_URL);
  engine = await webllm.CreateMLCEngine(id, {
    initProgressCallback: (report) => onProgress(report.progress),
  });
  loadedId = id;
}

export function stopWebLlm() {
  engine?.interruptGenerate();
}

export async function generateWebLlm(messages, params, onText) {
  if (!engine) throw new Error("Model not loaded yet.");
  const stream = await engine.chat.completions.create({
    messages,
    stream: true,
    max_tokens: params.maxTokens,
    temperature: params.temperature,
    top_p: params.topP,
  });
  let text = "";
  let tokens = 0;
  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content;
    if (!delta) continue;
    text += delta;
    tokens += 1;
    onText(text, tokens);
  }
  return { text, tokens };
}
