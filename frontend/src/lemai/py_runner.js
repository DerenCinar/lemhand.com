// Sandboxed Browser Python Tool Engine for LemAI's Internal Python Model (LemAI-Py)
// 1. Detects computational, algebraic, geometric & algorithmic tasks suited for a Python tool
// 2. Extracts exact (nums, text, dates) inputs so LemAI-Py writes reusable algorithms with 0 digit errors
// 3. Includes an algebraic/math Python synthesizer fallback (line intersections, systems, quadratics,
//    linear equations, slope/distance/midpoint, derivatives) executed in the same Pyodide sandbox!
// 4. Validates generated Python against a strict security allowlist and executes inside an isolated Worker

const ALLOWED_IMPORTS = new Set([
  "math", "statistics", "datetime", "calendar", "fractions", "decimal",
  "itertools", "collections", "string", "re", "json", "random", "hashlib", "base64",
]);

const FORBIDDEN_PATTERNS = [
  /\b(?:open|exec|eval|compile|__import__|globals|locals|vars|dir|getattr|setattr|delattr|breakpoint|input|memoryview|type|object)\s*\(/,
  /__[a-zA-Z0-9_]+__/,
  /\b(?:os|sys|subprocess|shutil|socket|urllib|http|requests|pathlib|importlib|ctypes|pickle|builtins|io|tempfile|signal|threading|multiprocessing|js|pyodide|pyodide_js|micropip|emscripten)\b/,
];

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

export function shouldUsePythonTool(question) {
  const q = String(question || "").trim();
  if (q.length < 6 || q.length > 320) return false;
  const low = q.toLowerCase();
  return /\b(intersect|intersection|lines?\s+meet|two\s+lines|system\s+of\s+equations?|solve\s+for\s+[a-z]|quadratic|roots?\s+of|derivative\s+of|slope\s+(?:of|between)|midpoint|distance\s+between\s*\(|compound\s+interest|monthly\s+payment|mortgage|loan\s+at|prime\s+factor|prime\s+number|is\s+\d+\s+(?:a\s+)?prime|list\s+all\s+primes|all\s+primes|standard\s+deviation|std\s+dev|median\s+of|average\s+of|mean,\s*median|statistics\s+of|gcd|lcm|greatest\s+common|least\s+common|factorial|\d+\s+choose\s+\d+|combinations|permutations|fibonacci|hypotenuse|circle\s+with\s+radius|circle\s+area|sphere\s+with\s+radius|cylinder\s+with|area\s+of\s+a\s+triangle|days\s+(?:are\s+)?between|day\s+of\s+the\s+week|leap\s+year|reverse\s+(?:the\s+text|['"])|count\s+the\s+vowels|how\s+many\s+vowels|palindrome|caesar\s+cipher|split\s+a\s+\$|sort\s+(?:these|and\s+remove)|to\s+binary|in\s+binary|to\s+hex|in\s+hex|hex\s+color|rgb\s*\(|kinetic\s+energy|calculate\s+bmi|bmi\s+for)\b/i.test(low);
}

// Parse a linear expression of x like "3x+1", "-2.5x - 4", "x+3", "-x", "5 - 2x", "y = 3x + 1"
function parseLinearOfX(exprRaw) {
  let s = String(exprRaw || "").trim();
  s = s.replace(/^y\s*=\s*/i, "").replace(/\s+/g, "");
  if (!s || !/^[0-9a-zA-Z.+\-*/()]+$/.test(s)) return null;
  if (!/x/i.test(s)) {
    const val = Number(s);
    return Number.isFinite(val) ? { m: 0, b: val } : null;
  }
  s = s.replace(/X/g, "x");
  // Tokenize signed terms like "+3x", "-x", "+1", "-2.5"
  const norm = s.startsWith("+") || s.startsWith("-") ? s : "+" + s;
  const terms = norm.match(/[+-][^+-]+/g);
  if (!terms || terms.join("") !== norm) return null;
  let m = 0;
  let b = 0;
  for (const t of terms) {
    if (t.includes("x")) {
      const coeffStr = t.replace(/\*?x$/, "");
      if (coeffStr === "+" || coeffStr === "") m += 1;
      else if (coeffStr === "-") m -= 1;
      else {
        const v = Number(coeffStr);
        if (!Number.isFinite(v)) return null;
        m += v;
      }
    } else {
      const v = Number(t);
      if (!Number.isFinite(v)) return null;
      b += v;
    }
  }
  return { m, b };
}

// Parse standard 2-variable linear equation: "2x + 3y = 7" -> { a: 2, b: 3, c: 7 }
function parseStandardLinearEq(eqRaw) {
  const parts = String(eqRaw || "").split("=");
  if (parts.length !== 2) return null;
  const lhs = parts[0].replace(/\s+/g, "").replace(/X/g, "x").replace(/Y/g, "y");
  const rhs = Number(parts[1].replace(/\s+/g, ""));
  if (!lhs || !Number.isFinite(rhs)) return null;
  const norm = lhs.startsWith("+") || lhs.startsWith("-") ? lhs : "+" + lhs;
  const terms = norm.match(/[+-][^+-]+/g);
  if (!terms || terms.join("") !== norm) return null;
  let a = 0, b = 0, cOffset = 0;
  for (const t of terms) {
    if (t.includes("x")) {
      const cs = t.replace(/\*?x$/, "");
      a += cs === "+" ? 1 : (cs === "-" ? -1 : Number(cs));
    } else if (t.includes("y")) {
      const cs = t.replace(/\*?y$/, "");
      b += cs === "+" ? 1 : (cs === "-" ? -1 : Number(cs));
    } else {
      cOffset += Number(t);
    }
  }
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(cOffset)) return null;
  return { a, b, c: rhs - cOffset };
}

// Deterministic Python code synthesizer for algebra, geometry, calculus & equations
// Runs inside the exact same Pyodide WebAssembly Python sandbox!
export function synthesizeMathPythonTool(question) {
  const q = String(question || "").trim();
  const low = q.toLowerCase();

  // 1. Intersection of two lines (e.g. "point where two lines meet: 3x+1 and 2x-1", "y = 2x+3 and y = -x+9", "2x+3y=7 and x-y=1")
  if (/\b(intersect|intersection|lines?\s+meet|two\s+lines|meet\s*:|cross|system\s+of\s+equations?)\b/i.test(low)) {
    const eqMatches = q.match(/(?:y\s*=\s*)?[+-]?\s*(?:\d*(?:\.\d+)?\*?[xy]|(?:\d+(?:\.\d+)?))(?:\s*[+-]\s*(?:\d*(?:\.\d+)?\*?[xy]|\d+(?:\.\d+)?))+(?:\s*=\s*[+-]?\d+(?:\.\d+)?)?/gi) || [];
    const cleaned = eqMatches.map((s) => s.trim()).filter((s) => /[xy]/i.test(s));

    // Standard form ax + by = c (both contain '=' and 'y' on LHS)
    if (cleaned.length >= 2 && cleaned[0].includes("=") && cleaned[1].includes("=") && !/^y\s*=/i.test(cleaned[0])) {
      const e1 = parseStandardLinearEq(cleaned[0]);
      const e2 = parseStandardLinearEq(cleaned[1]);
      if (e1 && e2) {
        return `from fractions import Fraction
def run(nums, text, dates):
    a1, b1, c1 = ${e1.a}, ${e1.b}, ${e1.c}
    a2, b2, c2 = ${e2.a}, ${e2.b}, ${e2.c}
    det = a1 * b2 - a2 * b1
    if det == 0:
        return "Lines are parallel or identical (no unique intersection)."
    x = Fraction(c1 * b2 - c2 * b1, det) if all(isinstance(v, int) for v in (a1,b1,c1,a2,b2,c2)) else (c1 * b2 - c2 * b1) / det
    y = Fraction(a1 * c2 - a2 * c1, det) if all(isinstance(v, int) for v in (a1,b1,c1,a2,b2,c2)) else (a1 * c2 - a2 * c1) / det
    fmt = lambda v: str(v.numerator) if isinstance(v, Fraction) and v.denominator == 1 else (f"{v} ({float(v):.4g})" if isinstance(v, Fraction) else f"{v:.6g}")
    return f"Intersection point: ({fmt(x)}, {fmt(y)})"`;
      }
    }

    // Slope-intercept form: 3x+1 and 2x-1  OR  y = 3x + 1 and y = 2x - 1
    if (cleaned.length >= 2) {
      const l1 = parseLinearOfX(cleaned[0]);
      const l2 = parseLinearOfX(cleaned[1]);
      if (l1 && l2) {
        return `from fractions import Fraction
def run(nums, text, dates):
    m1, b1 = Fraction(str(${l1.m})), Fraction(str(${l1.b}))
    m2, b2 = Fraction(str(${l2.m})), Fraction(str(${l2.b}))
    if m1 == m2:
        if b1 == b2:
            return "The two lines are identical (infinitely many intersection points)."
        return f"No intersection — the lines are parallel (same slope {m1})."
    x = (b2 - b1) / (m1 - m2)
    y = m1 * x + b1
    fmt = lambda v: str(v.numerator) if v.denominator == 1 else f"{v} ({float(v):.4g})"
    return f"The lines y = ${cleaned[0].replace(/^y\s*=\s*/i, "")} and y = ${cleaned[1].replace(/^y\s*=\s*/i, "")} intersect at ({fmt(x)}, {fmt(y)})."`;
      }
    }
  }

  // 2. Slope, midpoint, distance, and line equation between two points (x1, y1) and (x2, y2)
  const pts = [...q.matchAll(/\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g)];
  if (pts.length >= 2 && /\b(slope|distance|midpoint|line\s+through|between)\b/i.test(low)) {
    const [x1, y1] = [Number(pts[0][1]), Number(pts[0][2])];
    const [x2, y2] = [Number(pts[1][1]), Number(pts[1][2])];
    return `import math
def run(nums, text, dates):
    x1, y1, x2, y2 = ${x1}, ${y1}, ${x2}, ${y2}
    dist = math.hypot(x2 - x1, y2 - y1)
    mx, my = (x1 + x2) / 2, (y1 + y2) / 2
    if x2 == x1:
        slope_str = "undefined (vertical line x = " + str(x1) + ")"
    else:
        m = (y2 - y1) / (x2 - x1)
        b = y1 - m * x1
        slope_str = f"{m:.6g} (line: y = {m:.6g}x + {b:.6g})"
    return f"Points ({x1}, {y1}) and ({x2}, {y2}): Distance = {dist:.6g} | Midpoint = ({mx:.6g}, {my:.6g}) | Slope = {slope_str}"`;
  }

  // 3. Single linear equation: "solve 3x + 5 = 20" or "2x - 4 = 5x + 8"
  const eqM = q.match(/([+-]?\s*(?:\d*(?:\.\d+)?\*?x|\d+(?:\.\d+)?)(?:\s*[+-]\s*(?:\d*(?:\.\d+)?\*?x|\d+(?:\.\d+)?))*)\s*=\s*([+-]?\s*(?:\d*(?:\.\d+)?\*?x|\d+(?:\.\d+)?)(?:\s*[+-]\s*(?:\d*(?:\.\d+)?\*?x|\d+(?:\.\d+)?))*)/i);
  if (eqM && !/x\s*\^/i.test(q) && /x/i.test(eqM[0]) && !/y/i.test(eqM[0])) {
    const left = parseLinearOfX(eqM[1]);
    const right = parseLinearOfX(eqM[2]);
    if (left && right) {
      return `from fractions import Fraction
def run(nums, text, dates):
    m = Fraction(str(${left.m})) - Fraction(str(${right.m}))
    b = Fraction(str(${right.b})) - Fraction(str(${left.b}))
    if m == 0:
        return "Infinitely many solutions." if b == 0 else "No solution."
    x = b / m
    val = str(x.numerator) if x.denominator == 1 else f"{x} ({float(x):.6g})"
    return f"Solution: x = {val}"`;
    }
  }

  // 4. Quadratic equation: "2x^2 - 5x + 2 = 0" or "roots of x^2 - 9" (skip if asking for derivative)
  const quadM = !/\bderivative\b/i.test(low) ? q.match(/([+-]?\s*\d*(?:\.\d+)?)?\s*x\s*\^\s*2(?:\s*([+-]\s*\d*(?:\.\d+)?)\s*x)?(?:\s*([+-]\s*\d+(?:\.\d+)?))?/i) : null;
  if (quadM) {
    const parseCoeff = (s, def = 0) => {
      if (!s) return def;
      const c = s.replace(/\s+/g, "");
      if (c === "" || c === "+") return 1;
      if (c === "-") return -1;
      return Number(c);
    };
    const a = parseCoeff(quadM[1], 1);
    const b = parseCoeff(quadM[2], 0);
    const c = parseCoeff(quadM[3], 0);
    if (Number.isFinite(a) && a !== 0 && Number.isFinite(b) && Number.isFinite(c)) {
      return `import math
def run(nums, text, dates):
    a, b, c = ${a}, ${b}, ${c}
    d = b * b - 4 * a * c
    if d > 0:
        r1 = (-b + math.sqrt(d)) / (2 * a)
        r2 = (-b - math.sqrt(d)) / (2 * a)
        return f"Two real roots: x = {r1:.6g} and x = {r2:.6g}"
    if d == 0:
        return f"One repeated real root: x = {-b / (2 * a):.6g}"
    re_p = -b / (2 * a)
    im_p = math.sqrt(-d) / (2 * a)
    return f"Complex roots: x = {re_p:.6g} + {im_p:.6g}i and {re_p:.6g} - {im_p:.6g}i"`;
    }
  }

  // 5. Polynomial derivative: "derivative of 3x^3 - 2x^2 + 5x - 1"
  if (/\bderivative\b/i.test(low) && /x/i.test(q)) {
    const exprM = q.match(/derivative\s+(?:of\s+)?([0-9a-zA-Z\s^+\-.]+)/i);
    if (exprM) {
      const expr = exprM[1].replace(/\s+/g, "").replace(/X/g, "x");
      const norm = expr.startsWith("+") || expr.startsWith("-") ? expr : "+" + expr;
      const terms = norm.match(/[+-][^+-]+/g) || [];
      const poly = [];
      for (const t of terms) {
        const pm = t.match(/^([+-]?\d*(?:\.\d+)?)x(?:\^(\d+))?$/);
        if (pm) {
          const cs = pm[1];
          const coef = cs === "+" || cs === "" ? 1 : (cs === "-" ? -1 : Number(cs));
          const deg = pm[2] ? Number(pm[2]) : 1;
          if (Number.isFinite(coef) && deg >= 1) poly.push([coef, deg]);
        }
      }
      if (poly.length) {
        return `def run(nums, text, dates):
    terms = ${JSON.stringify(poly)}
    out = []
    for c, d in terms:
        nc, nd = c * d, d - 1
        if nc == 0:
            continue
        sign = " + " if (nc > 0 and out) else (" - " if nc < 0 else "")
        ac = abs(nc)
        c_str = "" if (ac == 1 and nd > 0) else (str(int(ac)) if ac == int(ac) else str(ac))
        x_str = "" if nd == 0 else ("x" if nd == 1 else f"x^{nd}")
        out.append(f"{sign}{c_str}{x_str}")
    return "Derivative: " + ("".join(out) or "0")`;
      }
    }
  }

  // 6. Direct arithmetic expression fallback inside Python (e.g. "calculate (14^2 + 58) / 3")
  const mathExprM = q.match(/([0-9().+\-*/^\s]{3,60})/);
  if (mathExprM && /[+\-*/^]/.test(mathExprM[1]) && /\d/.test(mathExprM[1])) {
    const pyExpr = mathExprM[1].trim().replace(/\^/g, "**");
    if (/^[0-9().+\-*/\s]+$/.test(pyExpr)) {
      return `def run(nums, text, dates):
    result = ${pyExpr}
    return f"Result: {result:.10g}" if isinstance(result, float) else f"Result: {result}"`;
    }
  }

  return null;
}

export function extractToolInputs(question) {
  const text = String(question || "").trim();
  const dates = [];
  let stripped = text;

  stripped = stripped.replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (_, y, m, d) => {
    dates.push([Number(y), Number(m), Number(d)]);
    return " ";
  });

  stripped = stripped.replace(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/gi,
    (_, mon, day, yr) => {
      const m = MONTHS[mon.toLowerCase()];
      const y = yr ? Number(yr) : new Date().getUTCFullYear();
      dates.push([y, m, Number(day)]);
      return " ";
    }
  );

  stripped = stripped
    .replace(/#[0-9a-fA-F]{6}\b/g, " ")
    .replace(/[a-zA-Z]\s*\^\s*2\b/g, " ")
    .replace(/(\d),(\d{3})\b/g, "$1$2");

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
