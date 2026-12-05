// Sandboxed Browser Python Tool Engine for LemAI's Internal Python Model (LemAI-Py)
// 1. Detects computational / algorithmic tasks suited for a generated Python tool
// 2. Extracts exact (nums, text, dates) inputs so LemAI-Py writes reusable algorithms with 0 digit errors
// 3. Validates generated Python against a strict security allowlist
// 4. Executes def run(nums, text, dates): inside an isolated Pyodide WebAssembly Web Worker with timeout

const ALLOWED_IMPORTS = new Set([
  "math", "statistics", "datetime", "calendar", "fractions", "decimal",
  "itertools", "collections", "string", "re", "json", "random", "hashlib", "base64",
]);

const FORBIDDEN_PATTERNS = [
  /\b(?:open|exec|eval|compile|__import__|globals|locals|vars|dir|getattr|setattr|delattr|breakpoint|input|memoryview|type|object)\s*\(/,
  /__[a-zA-Z0-9_]+__/,
  /\b(?:os|sys|subprocess|shutil|socket|urllib|http|requests|pathlib|importlib|ctypes|pickle|builtins|io|tempfile|signal|threading|multiprocessing)\b/,
];

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

export function shouldUsePythonTool(question) {
  const q = String(question || "").trim();
  if (q.length < 8 || q.length > 280) return false;
  const low = q.toLowerCase();
  return /\b(compound\s+interest|monthly\s+payment|mortgage|loan\s+at|prime\s+factor|prime\s+number|is\s+\d+\s+(?:a\s+)?prime|list\s+all\s+primes|all\s+primes|standard\s+deviation|std\s+dev|median\s+of|average\s+of|mean,\s*median|statistics\s+of|gcd|lcm|greatest\s+common|least\s+common|factorial|\d+\s+choose\s+\d+|combinations|permutations|fibonacci|quadratic|hypotenuse|circle\s+with\s+radius|circle\s+area|sphere\s+with\s+radius|cylinder\s+with|area\s+of\s+a\s+triangle|days\s+(?:are\s+)?between|day\s+of\s+the\s+week|leap\s+year|reverse\s+(?:the\s+text|['"])|count\s+the\s+vowels|how\s+many\s+vowels|palindrome|caesar\s+cipher|split\s+a\s+\$|sort\s+(?:these|and\s+remove)|to\s+binary|in\s+binary|to\s+hex|in\s+hex|hex\s+color|rgb\s*\(|kinetic\s+energy|calculate\s+bmi|bmi\s+for)\b/i.test(low);
}

export function extractToolInputs(question) {
  const text = String(question || "").trim();
  const dates = [];
  let stripped = text;

  // ISO dates: YYYY-MM-DD
  stripped = stripped.replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (_, y, m, d) => {
    dates.push([Number(y), Number(m), Number(d)]);
    return " ";
  });

  // Natural dates: "March 1, 2026" or "March 1"
  stripped = stripped.replace(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/gi,
    (_, mon, day, yr) => {
      const m = MONTHS[mon.toLowerCase()];
      const y = yr ? Number(yr) : new Date().getUTCFullYear();
      dates.push([y, m, Number(day)]);
      return " ";
    }
  );

  // Strip hex colors and exponents like x^2 (including 1x^2) so they don't pollute nums
  stripped = stripped
    .replace(/#[0-9a-fA-F]{6}\b/g, " ")
    .replace(/[a-zA-Z]\s*\^\s*2\b/g, " ")
    .replace(/(\d),(\d{3})\b/g, "$1$2");

  // Handle explicit signed quadratic terms like "- 5x" -> "-5"
  stripped = stripped.replace(/-\s+(\d+(?:\.\d+)?)\s*[a-zA-Z]?/g, " -$1 ");

  const nums = (stripped.match(/-?\d+(?:\.\d+)?/g) || []).map(Number).filter(Number.isFinite);
  return { nums, text, dates };
}

export function extractPythonToolCode(rawGenerated) {
  let txt = String(rawGenerated || "").replace(/\r\n/g, "\n");
  if (txt.includes("# End")) txt = txt.split("# End")[0];
  if (txt.includes("# Task:")) txt = txt.split("# Task:")[0];
  return txt.trim();
}

export function validateSafePython(code) {
  const src = String(code || "").trim();
  if (!src || src.length > 2500) {
    return { ok: false, reason: "Generated Python tool is empty or too large." };
  }
  if (!/\bdef\s+run\s*\([^)]*\)\s*:/.test(src)) {
    return { ok: false, reason: "Tool must define def run(...):" };
  }
  for (const pat of FORBIDDEN_PATTERNS) {
    if (pat.test(src)) {
      return { ok: false, reason: "Blocked unsafe Python construct." };
    }
  }
  const lines = src.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    const impM = trimmed.match(/^import\s+([A-Za-z0-9_,\s]+)$/);
    if (impM) {
      for (const mod of impM[1].split(",").map((s) => s.trim())) {
        if (!ALLOWED_IMPORTS.has(mod)) {
          return { ok: false, reason: `Module '${mod}' is not allowed in sandbox.` };
        }
      }
      continue;
    }
    const fromM = trimmed.match(/^from\s+([A-Za-z0-9_]+)\s+import\s+/);
    if (fromM) {
      if (!ALLOWED_IMPORTS.has(fromM[1])) {
        return { ok: false, reason: `Module '${fromM[1]}' is not allowed in sandbox.` };
      }
      continue;
    }
    if (/^(?:import|from)\b/.test(trimmed)) {
      return { ok: false, reason: "Disallowed import syntax." };
    }
  }
  return { ok: true };
}

const PYODIDE_WORKER_SRC = `
let pyodideReady = null;
async function getPyodide() {
  if (!pyodideReady) {
    importScripts("https://cdn.jsdelivr.net/pyodide/v0.27.4/full/pyodide.js");
    pyodideReady = loadPyodide({ indexURL: "https://cdn.jsdelivr.net/pyodide/v0.27.4/full/" });
  }
  return pyodideReady;
}

self.onmessage = async (ev) => {
  const { id, code, inputs } = ev.data || {};
  try {
    const py = await getPyodide();
    py.globals.set("_tool_src", code);
    py.globals.set("_tool_inputs_json", JSON.stringify(inputs || { nums: [], text: "", dates: [] }));
    const out = await py.runPythonAsync(\`
import json as _json
_inp = _json.loads(_tool_inputs_json)
_safe_builtins = {
  "abs": abs, "all": all, "any": any, "bin": bin, "bool": bool, "chr": chr,
  "dict": dict, "divmod": divmod, "enumerate": enumerate, "filter": filter,
  "float": float, "format": format, "frozenset": frozenset, "hex": hex,
  "int": int, "isinstance": isinstance, "len": len, "list": list, "map": map,
  "max": max, "min": min, "oct": oct, "ord": ord, "pow": pow, "range": range,
  "reversed": reversed, "round": round, "set": set, "slice": slice,
  "sorted": sorted, "str": str, "sum": sum, "tuple": tuple, "zip": zip,
  "Exception": Exception, "ValueError": ValueError, "ZeroDivisionError": ZeroDivisionError,
  "__import__": __import__,
}
_ns = {"__builtins__": _safe_builtins}
exec(_tool_src, _ns)
_fn = _ns["run"]
try:
    _res = _fn(_inp["nums"], _inp["text"], _inp["dates"])
except TypeError:
    _res = _fn()
str(_res)
\`);
    self.postMessage({ id, ok: true, result: String(out) });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
`;

let pyWorker = null;
let pyReqId = 0;

function getPyWorker() {
  if (!pyWorker) {
    const blob = new Blob([PYODIDE_WORKER_SRC], { type: "application/javascript" });
    pyWorker = new Worker(URL.createObjectURL(blob));
  }
  return pyWorker;
}

export function runSandboxedPython(code, questionText = "", timeoutMs = 18000) {
  const check = validateSafePython(code);
  if (!check.ok) {
    return Promise.resolve({ ok: false, error: check.reason });
  }
  if (typeof Worker === "undefined" || typeof Blob === "undefined") {
    return Promise.resolve({ ok: false, error: "Browser Worker unavailable." });
  }
  const inputs = extractToolInputs(questionText);
  return new Promise((resolve) => {
    const w = getPyWorker();
    const id = ++pyReqId;
    const timer = setTimeout(() => {
      try { w.terminate(); } catch {}
      pyWorker = null;
      resolve({ ok: false, error: "Python tool timed out." });
    }, timeoutMs);

    const onMsg = (ev) => {
      if (ev.data?.id !== id) return;
      clearTimeout(timer);
      w.removeEventListener("message", onMsg);
      w.removeEventListener("error", onErr);
      resolve(ev.data.ok ? { ok: true, result: ev.data.result } : { ok: false, error: ev.data.error });
    };
    const onErr = (err) => {
      clearTimeout(timer);
      w.removeEventListener("message", onMsg);
      w.removeEventListener("error", onErr);
      try { w.terminate(); } catch {}
      pyWorker = null;
      resolve({ ok: false, error: String(err?.message || "Worker execution failed") });
    };
    w.addEventListener("message", onMsg);
    w.addEventListener("error", onErr);
    w.postMessage({ id, code, inputs });
  });
}
