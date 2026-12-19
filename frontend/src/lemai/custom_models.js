// Custom model registry, curated in-browser Hugging Face (WebGPU/WASM) presets,
// and local AI server (Ollama / LM Studio / OpenAI-compatible) discovery + streaming client.

const CUSTOM_MODELS_KEY = "lemai_custom_models_v1";

// Presets with an `mlcId` run on WebLLM; the rest run on Transformers.js.
export const BROWSER_MODEL_PRESETS = [
  {
    repoId: "onnx-community/Qwen2.5-0.5B-Instruct",
    name: "Qwen 2.5 0.5B",
    subtitle: "In-browser WebGPU • Fast Qwen 2.5 (~350 MB)",
    sizeLabel: "~350 MB",
    dtype: "q4",
    tag: "Qwen",
  },
  {
    repoId: "onnx-community/Qwen2.5-1.5B-Instruct",
    name: "Qwen 2.5 1.5B",
    subtitle: "In-browser WebGPU • Smart multilingual Qwen (~900 MB)",
    sizeLabel: "~900 MB",
    mlcId: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC",
    dtype: "q4f16",
    tag: "Qwen",
  },
  {
    repoId: "onnx-community/Qwen3-0.6B-ONNX",
    name: "Qwen 3 0.6B",
    subtitle: "In-browser WebGPU • Latest Qwen 3 compact (~460 MB)",
    sizeLabel: "~460 MB",
    dtype: "q4f16",
    tag: "Qwen",
  },
  {
    repoId: "onnx-community/DeepSeek-R1-Distill-Qwen-1.5B-ONNX",
    name: "DeepSeek-R1 Qwen 1.5B",
    subtitle: "In-browser WebGPU • Reasoning Qwen distill (~1.1 GB)",
    sizeLabel: "~1.1 GB",
    dtype: "q4f16",
    tag: "Reasoning",
  },
  {
    repoId: "HuggingFaceTB/SmolLM2-360M-Instruct",
    name: "SmolLM2 360M",
    subtitle: "In-browser WebGPU • Ultra-fast lightweight (~240 MB)",
    sizeLabel: "~240 MB",
    dtype: "q4",
    tag: "Fast",
  },
  {
    repoId: "onnx-community/Llama-3.2-1B-Instruct-q4f16",
    name: "Llama 3.2 1B",
    subtitle: "In-browser WebGPU • Meta Llama 3.2 1B (~760 MB)",
    sizeLabel: "~760 MB",
    dtype: "q4f16",
    tag: "Llama",
  },
  {
    repoId: "mlc-ai/Qwen2.5-3B-Instruct-q4f16_1-MLC",
    name: "Qwen 2.5 3B",
    subtitle: "In-browser WebGPU • Stronger Qwen, needs ~3 GB GPU memory (~1.7 GB)",
    sizeLabel: "~1.7 GB",
    mlcId: "Qwen2.5-3B-Instruct-q4f16_1-MLC",
    dtype: "q4f16",
    tag: "Qwen",
  },
  {
    repoId: "mlc-ai/Qwen2.5-7B-Instruct-q4f16_1-MLC",
    name: "Qwen 2.5 7B",
    subtitle: "In-browser WebGPU • Largest Qwen, needs ~6 GB GPU memory (~4.3 GB)",
    sizeLabel: "~4.3 GB",
    mlcId: "Qwen2.5-7B-Instruct-q4f16_1-MLC",
    dtype: "q4f16",
    tag: "Qwen",
  },
];

export const LOCAL_SERVER_PRESETS = [
  {
    id: "ollama",
    label: "Ollama",
    baseUrl: "http://localhost:11434",
    placeholderModel: "qwen2.5:7b",
    hint: "Run with OLLAMA_ORIGINS=* if your browser blocks localhost requests.",
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    baseUrl: "http://localhost:1234/v1",
    placeholderModel: "qwen2.5-7b-instruct",
    hint: "Enable CORS in LM Studio Developer / Local Server settings.",
  },
  {
    id: "llamacpp",
    label: "llama.cpp",
    baseUrl: "http://localhost:8080/v1",
    placeholderModel: "local-model",
    hint: "Start llama-server with --port 8080 (OpenAI-compatible API).",
  },
  {
    id: "custom",
    label: "Custom OpenAI API",
    baseUrl: "http://localhost:8000/v1",
    placeholderModel: "Qwen/Qwen2.5-7B-Instruct",
    hint: "Any local or self-hosted OpenAI-compatible /v1/chat/completions endpoint.",
  },
];

export function loadCustomModels() {
  try {
    const raw = localStorage.getItem(CUSTOM_MODELS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m) =>
        m &&
        typeof m.id === "string" &&
        typeof m.name === "string" &&
        (m.provider === "hf-browser" || m.provider === "local-server")
    );
  } catch {
    return [];
  }
}

export function saveCustomModels(list) {
  try {
    localStorage.setItem(CUSTOM_MODELS_KEY, JSON.stringify(list));
  } catch {
    /* ignore storage quota errors */
  }
}

export function createBrowserModelEntry({ repoId, name, subtitle, sizeLabel, dtype = "q4" }) {
  const cleanRepo = String(repoId || "").trim().replace(/^https?:\/\/huggingface\.co\//i, "").replace(/\/+$/, "");
  const fallbackName = cleanRepo.split("/").pop()?.replace(/-ONNX$/i, "").replace(/-Instruct$/i, "") || cleanRepo;
  const displayName = String(name || "").trim() || fallbackName;
  const safeDtype = String(dtype || "q4").trim() || "q4";
  const slug = cleanRepo.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return {
    id: `hf:${slug}:${safeDtype}`,
    name: displayName,
    subtitle: subtitle || `In-browser WebGPU • ${cleanRepo} (${safeDtype})`,
    sizeLabel: sizeLabel || "HF ONNX",
    group: "My Local Models",
    legacy: false,
    custom: true,
    provider: "hf-browser",
    repoId: cleanRepo,
    dtype: safeDtype,
  };
}

export function createLocalServerModelEntry({ baseUrl, modelId, name, serverLabel = "Local Server", apiKey = "" }) {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const cleanModel = String(modelId || "").trim();
  const displayName = String(name || "").trim() || cleanModel;
  const slug = `${cleanUrl}:${cleanModel}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64);
  const hostShort = cleanUrl.replace(/^https?:\/\//i, "").replace(/\/v1$/i, "");
  return {
    id: `local:${slug}`,
    name: displayName,
    subtitle: `${serverLabel} • ${hostShort}`,
    sizeLabel: serverLabel,
    group: "My Local Models",
    legacy: false,
    custom: true,
    provider: "local-server",
    baseUrl: cleanUrl,
    modelId: cleanModel,
    serverLabel,
    apiKey: String(apiKey || "").trim(),
  };
}

export function normalizeBaseUrl(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

function isOllamaBase(baseUrl) {
  const u = normalizeBaseUrl(baseUrl).toLowerCase();
  return u.includes(":11434") && !u.endsWith("/v1");
}

function formatBytesShort(bytes) {
  const n = Number(bytes || 0);
  if (!n || n <= 0) return "";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  return `${Math.round(n / 1e6)} MB`;
}

export async function discoverLocalServerModels(baseUrl, apiKey = "") {
  const clean = normalizeBaseUrl(baseUrl);
  if (!clean) throw new Error("Enter a server URL first.");

  const headers = {};
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

  // Try Ollama native /api/tags first when pointing at Ollama default port
  if (isOllamaBase(clean)) {
    try {
      const res = await fetch(`${clean}/api/tags`, { headers });
      if (res.ok) {
        const data = await res.json();
        const models = Array.isArray(data?.models) ? data.models : [];
        return models.map((m) => ({
          modelId: m.name || m.model,
          name: m.name || m.model,
          sizeLabel: formatBytesShort(m.size),
        }));
      }
    } catch {
      // Fall through to OpenAI-compatible /v1/models check
    }
  }

  const modelsUrl = clean.endsWith("/v1") ? `${clean}/models` : `${clean}/v1/models`;
  let res;
  try {
    res = await fetch(modelsUrl, { headers });
  } catch (err) {
    throw new Error(
      `Could not reach ${clean}. Make sure your local server is running and CORS is enabled (e.g. OLLAMA_ORIGINS=*).`
    );
  }
  if (!res.ok) {
    throw new Error(`Server returned HTTP ${res.status} from ${modelsUrl}`);
  }
  const data = await res.json();
  const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
  return list
    .map((m) => {
      const id = m.id || m.name || m.model;
      return id ? { modelId: id, name: id, sizeLabel: formatBytesShort(m.size) } : null;
    })
    .filter(Boolean);
}

export async function streamLocalServerChat({
  modelEntry,
  messages,
  params = {},
  signal,
  onToken,
}) {
  const clean = normalizeBaseUrl(modelEntry.baseUrl);
  const useOllamaNative = isOllamaBase(clean);
  const url = useOllamaNative
    ? `${clean}/api/chat`
    : clean.endsWith("/v1")
      ? `${clean}/chat/completions`
      : `${clean}/v1/chat/completions`;

  const headers = { "Content-Type": "application/json" };
  if (modelEntry.apiKey) headers["Authorization"] = `Bearer ${modelEntry.apiKey}`;

  const body = useOllamaNative
    ? {
        model: modelEntry.modelId,
        messages,
        stream: true,
        options: {
          temperature: Number(params.temperature ?? 0.6),
          top_p: Number(params.topP ?? 0.92),
          num_predict: Math.max(128, Number(params.maxTokens ?? 512)),
        },
      }
    : {
        model: modelEntry.modelId,
        messages,
        stream: true,
        temperature: Number(params.temperature ?? 0.6),
        top_p: Number(params.topP ?? 0.92),
        max_tokens: Math.max(128, Number(params.maxTokens ?? 512)),
      };

  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      return { text: "", tokens: 0, tokPerSec: 0, stopped: true };
    }
    throw new Error(
      `Could not connect to ${clean}. Ensure ${modelEntry.serverLabel || "your local server"} is running and allows CORS.`
    );
  }

  if (!res.ok) {
    let errDetail = "";
    try {
      errDetail = (await res.text()).slice(0, 200);
    } catch {
      /* ignore */
    }
    throw new Error(`Local server error (HTTP ${res.status}): ${errDetail || res.statusText}`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error("Streaming response body is unavailable.");

  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let tokens = 0;
  const t0 = performance.now();

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;

        let jsonStr = line;
        if (line.startsWith("data:")) {
          jsonStr = line.slice(5).trim();
          if (jsonStr === "[DONE]") continue;
        } else if (!useOllamaNative) {
          continue;
        }

        let parsed;
        try {
          parsed = JSON.parse(jsonStr);
        } catch {
          continue;
        }

        const delta = useOllamaNative
          ? parsed?.message?.content || ""
          : parsed?.choices?.[0]?.delta?.content || "";

        if (delta) {
          fullText += delta;
          tokens += 1;
          const elapsed = Math.max(0.001, (performance.now() - t0) / 1000);
          onToken?.({
            text: fullText,
            tokens,
            tokPerSec: tokens / elapsed,
          });
        }
      }
    }
  } catch (err) {
    if (err?.name === "AbortError") {
      const elapsed = Math.max(0.001, (performance.now() - t0) / 1000);
      return { text: fullText.trim(), tokens, tokPerSec: tokens / elapsed, stopped: true };
    }
    throw err;
  }

  const elapsed = Math.max(0.001, (performance.now() - t0) / 1000);
  return {
    text: fullText.trim(),
    tokens,
    tokPerSec: tokens / elapsed,
    stopped: false,
  };
}

const LANG_META = {
  html: { ext: "html", mime: "text/html", label: "HTML", previewable: true },
  htm: { ext: "html", mime: "text/html", label: "HTML", previewable: true },
  svg: { ext: "svg", mime: "image/svg+xml", label: "SVG", previewable: true },
  css: { ext: "css", mime: "text/css", label: "CSS", previewable: false },
  js: { ext: "js", mime: "text/javascript", label: "JavaScript", previewable: false },
  javascript: { ext: "js", mime: "text/javascript", label: "JavaScript", previewable: false },
  jsx: { ext: "jsx", mime: "text/javascript", label: "JSX", previewable: false },
  ts: { ext: "ts", mime: "text/typescript", label: "TypeScript", previewable: false },
  typescript: { ext: "ts", mime: "text/typescript", label: "TypeScript", previewable: false },
  tsx: { ext: "tsx", mime: "text/typescript", label: "TSX", previewable: false },
  py: { ext: "py", mime: "text/x-python", label: "Python", previewable: false },
  python: { ext: "py", mime: "text/x-python", label: "Python", previewable: false },
  json: { ext: "json", mime: "application/json", label: "JSON", previewable: false },
  cpp: { ext: "cpp", mime: "text/x-c++src", label: "C++", previewable: false },
  "c++": { ext: "cpp", mime: "text/x-c++src", label: "C++", previewable: false },
  c: { ext: "c", mime: "text/x-csrc", label: "C", previewable: false },
  cs: { ext: "cs", mime: "text/plain", label: "C#", previewable: false },
  csharp: { ext: "cs", mime: "text/plain", label: "C#", previewable: false },
  java: { ext: "java", mime: "text/x-java-source", label: "Java", previewable: false },
  rs: { ext: "rs", mime: "text/plain", label: "Rust", previewable: false },
  rust: { ext: "rs", mime: "text/plain", label: "Rust", previewable: false },
  go: { ext: "go", mime: "text/plain", label: "Go", previewable: false },
  sql: { ext: "sql", mime: "application/sql", label: "SQL", previewable: false },
  sh: { ext: "sh", mime: "text/x-shellscript", label: "Shell", previewable: false },
  bash: { ext: "sh", mime: "text/x-shellscript", label: "Bash", previewable: false },
  php: { ext: "php", mime: "text/plain", label: "PHP", previewable: false },
  rb: { ext: "rb", mime: "text/plain", label: "Ruby", previewable: false },
  ruby: { ext: "rb", mime: "text/plain", label: "Ruby", previewable: false },
  swift: { ext: "swift", mime: "text/plain", label: "Swift", previewable: false },
  kotlin: { ext: "kt", mime: "text/plain", label: "Kotlin", previewable: false },
  kt: { ext: "kt", mime: "text/plain", label: "Kotlin", previewable: false },
};

export function getCanvasFileMeta(lang = "html") {
  const key = String(lang || "html").toLowerCase().trim();
  return LANG_META[key] || { ext: key && /^[a-z0-9]{1,6}$/.test(key) ? key : "txt", mime: "text/plain", label: key ? key.toUpperCase() : "Code", previewable: false };
}

function stripThinkBlocks(text) {
  return String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/gi, "");
}

function looksLikeRealCode(code, lang, isStreaming = false) {
  const trimmed = String(code || "").trim();
  if (!trimmed) return false;
  const nonEmptyLines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lang === "html" || lang === "htm" || lang === "svg") {
    return /<(?:!doctype|html|head|body|div|main|section|canvas|svg|script|style|h1|form|button)\b/i.test(trimmed);
  }
  if (isStreaming) {
    return nonEmptyLines.length >= 2 || trimmed.length >= 48;
  }
  if (nonEmptyLines.length >= 3 || trimmed.length >= 80) return true;
  // Allow compact 2-line functions/classes/imports
  return /\b(function|const|let|var|def|class|import|export|return|public|private|fn|func|SELECT|CREATE)\b/.test(trimmed) && nonEmptyLines.length >= 2;
}

function combineWebBlocks(htmlCode, cssBlocks = [], jsBlocks = []) {
  let out = String(htmlCode || "").trim();
  const css = cssBlocks.join("\n\n").trim();
  const js = jsBlocks.join("\n\n").trim();

  if (!/<html[\s>]/i.test(out)) {
    out = `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>LemAI Canvas</title>${css ? `\n  <style>\n${css}\n  </style>` : ""}\n</head>\n<body>\n${out}${js ? `\n  <script>\n${js}\n  <\/script>` : ""}\n</body>\n</html>`;
    return out;
  }

  if (css) {
    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, `<style>\n${css}\n</style>\n</head>`);
    } else {
      out = `<style>\n${css}\n</style>\n` + out;
    }
  }
  if (js) {
    if (/<\/body>/i.test(out)) {
      out = out.replace(/<\/body>/i, `<script>\n${js}\n<\/script>\n</body>`);
    } else {
      out = out + `\n<script>\n${js}\n<\/script>`;
    }
  }
  return out;
}

function deriveCodeTitle(code, lang, fallback = "Code Canvas") {
  if (lang === "html" || lang === "htm") {
    const m = String(code || "").match(/<title[^>]*>([^<]{1,80})<\/title>/i);
    if (m && m[1].trim()) return m[1].trim();
    const h1 = String(code || "").match(/<h1[^>]*>([^<]{1,80})<\/h1>/i);
    if (h1 && h1[1].trim()) return h1[1].trim();
    return "Web Canvas";
  }
  if (lang === "svg") return "SVG Graphic";
  const fnMatch = String(code || "").match(/(?:def|function|class|fn|func)\s+([A-Za-z_][A-Za-z0-9_]*)/);
  const meta = getCanvasFileMeta(lang);
  if (fnMatch && fnMatch[1]) return `${fnMatch[1]}.${meta.ext}`;
  return `${meta.label} Code` || fallback;
}

/**
 * Extracts real code from a custom model's response (streaming or final) for LemAI Canvas.
 * Combines separate HTML + CSS + JS fenced blocks into one live-previewable document,
 * or extracts the primary substantive code block (Python, JS, TS, C++, etc.) for the Canvas editor.
 */
export function extractCodeForCanvas(rawText, { isStreaming = false, forceCanvas = false } = {}) {
  const cleaned = stripThinkBlocks(rawText);
  if (!cleaned.trim()) return null;

  const blocks = [];
  const closedRe = /```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let match;
  let lastIndex = 0;
  while ((match = closedRe.exec(cleaned)) !== null) {
    blocks.push({
      lang: (match[1] || "").toLowerCase().trim(),
      code: match[2],
      closed: true,
    });
    lastIndex = closedRe.lastIndex;
  }

  // Also capture an in-progress unclosed fenced block while streaming
  if (isStreaming) {
    const tail = cleaned.slice(lastIndex);
    const openMatch = tail.match(/```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]+)$/);
    if (openMatch) {
      blocks.push({
        lang: (openMatch[1] || "").toLowerCase().trim(),
        code: openMatch[2],
        closed: false,
      });
    }
  }

  // 1) Check for HTML / SVG web blocks (and combine accompanying CSS/JS blocks!)
  const htmlBlock = blocks.find(
    (b) =>
      b.lang === "html" ||
      b.lang === "htm" ||
      (!b.lang && /<(?:!doctype\s+html|html[\s>])/i.test(b.code))
  );
  if (htmlBlock && (forceCanvas || looksLikeRealCode(htmlBlock.code, "html", isStreaming))) {
    const cssBlocks = blocks.filter((b) => b.lang === "css").map((b) => b.code);
    const jsBlocks = blocks.filter((b) => b.lang === "js" || b.lang === "javascript").map((b) => b.code);
    const combined = combineWebBlocks(htmlBlock.code, cssBlocks, jsBlocks);
    return {
      code: combined,
      lang: "html",
      previewable: true,
      title: deriveCodeTitle(combined, "html"),
      closed: htmlBlock.closed,
    };
  }

  const svgBlock = blocks.find((b) => b.lang === "svg" || (!b.lang && /^\s*<svg[\s>]/i.test(b.code)));
  if (svgBlock && looksLikeRealCode(svgBlock.code, "svg", isStreaming)) {
    const wrapped = `<!doctype html>\n<html lang="en">\n<head><meta charset="UTF-8"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e100f;}</style></head>\n<body>${svgBlock.code.trim()}</body>\n</html>`;
    return {
      code: wrapped,
      lang: "svg",
      previewable: true,
      title: "SVG Canvas",
      closed: svgBlock.closed,
    };
  }

  // 2) Fallback: raw un-fenced HTML document
  const rawHtmlMatch = cleaned.match(/(<!doctype\s+html[\s\S]*?(?:<\/html>|$)|<html[\s>][\s\S]*?(?:<\/html>|$))/i);
  if (rawHtmlMatch && (forceCanvas || rawHtmlMatch[1].length >= 80)) {
    const html = rawHtmlMatch[1].trim();
    return {
      code: html,
      lang: "html",
      previewable: true,
      title: deriveCodeTitle(html, "html"),
      closed: /<\/html>/i.test(html),
    };
  }

  // 3) Non-HTML substantive code block (Python, JS, TS, C++, Rust, SQL, etc.)
  const codeCandidates = blocks.filter((b) => {
    const lang = b.lang || "txt";
    if (lang === "text" || lang === "markdown" || lang === "md") return false;
    return looksLikeRealCode(b.code, lang, isStreaming);
  });

  if (codeCandidates.length) {
    // Prefer the longest real code block
    codeCandidates.sort((a, b) => b.code.length - a.code.length);
    const best = codeCandidates[0];
    const lang = best.lang || "code";
    const meta = getCanvasFileMeta(lang);
    return {
      code: best.code.trim(),
      lang,
      previewable: meta.previewable,
      title: deriveCodeTitle(best.code, lang),
      closed: best.closed,
    };
  }

  return null;
}

/**
 * Splits a model response containing <think>...</think> blocks into
 * { hasThink, isThinking, thought, answer } for rendering a collapsible dropdown.
 */
export function parseThinkingResponse(rawText) {
  const src = String(rawText || "");
  if (!/<think>/i.test(src)) {
    return { hasThink: false, isThinking: false, thought: "", answer: src };
  }

  const thoughts = [];
  let isThinking = false;
  let answer = src.replace(/<think>([\s\S]*?)<\/think>/gi, (_, inner) => {
    const cleaned = String(inner || "").trim();
    if (cleaned) thoughts.push(cleaned);
    return "";
  });

  // Handle an unclosed <think> tag while the model is still streaming its thoughts
  const openIdx = answer.search(/<think>/i);
  if (openIdx !== -1) {
    isThinking = true;
    const partial = answer.slice(openIdx + 7).trim();
    if (partial) thoughts.push(partial);
    answer = answer.slice(0, openIdx);
  }

  return {
    hasThink: true,
    isThinking,
    thought: thoughts.join("\n\n").trim(),
    answer: answer.trim(),
  };
}

/**
 * Classifies a raw model download/load error into a simple, user-friendly title & summary.
 */
export function classifyModelLoadError(rawError, modelName = "This model") {
  const detail = String(rawError?.message || rawError || "Unknown error")
    .replace(/https?:\/\/\S+/g, "model source")
    .trim();
  const low = detail.toLowerCase();

  if (
    /webgpu|adapter|gpu|shader|float16|f16|dtype|onnx|unsupported|incompatible|not supported|out of memory|oom|allocation|wasm|architecture|model_type|unknown model/i.test(
      low
    )
  ) {
    return {
      title: "Model Not Compatible",
      message: `${modelName} isn't compatible with your browser or device hardware.`,
      detail,
      modelName,
    };
  }

  if (
    /fetch|network|offline|cors|404|403|401|500|502|503|timeout|aborted|download|failed to load resource|repo/i.test(
      low
    )
  ) {
    return {
      title: "Failed to Download",
      message: `Couldn't download ${modelName}. Check your internet connection or try another model.`,
      detail,
      modelName,
    };
  }

  return {
    title: "Failed to Load",
    message: `${modelName} couldn't be loaded right now. Try again or pick a different model.`,
    detail,
    modelName,
  };
}
