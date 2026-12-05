// Browser-native zero-API-key tool suite for LemAI 1.5:
// 1. Safe exact Math & Unit Converter (no eval!)
// 2. Live Open-Meteo Weather (CORS-open)
// 3. Wiktionary Definitions (CORS-open)
// 4. Smart Multi-Section Wikipedia + Simple English Wikipedia with multi-turn topic resolution

const STOPWORDS = new Set([
  "a","an","the","is","are","was","were","be","been","being","am","do","does","did",
  "can","could","will","would","should","may","might","what","whats","who","whos",
  "where","when","why","how","which","that","this","these","those","it","its","of",
  "in","on","at","to","for","from","with","about","by","as","into","or","and","but",
  "if","so","me","my","i","im","you","your","youre","we","our","they","their","he",
  "she","him","her","his","hers","them","tell","give","know","explain","mean","please",
  "some","any","good","best","make","makes","made","recommend","like","there","here",
  "just","really","more","else","also","too","very","much","many","other",
]);

const SKIP_EXACT = new Set([
  "hi", "hey", "hello", "yo", "sup", "thanks", "thank you", "ok", "okay", "cool",
  "nice", "bye", "goodbye", "good morning", "good night", "how are you",
  "who are you", "what is your name", "who made you", "who created you",
  "who built you", "hi lemmy", "hello lemmy", "hi lemai", "hello lemai",
  "what is your knowledge", "what do you know", "what can you do",
  "what can you help with", "how can you help", "how can you help me",
  "can you help me", "help me", "what do you do", "whats up", "how is it going",
  "tell me a joke", "tell me a story", "im bored", "i am bored",
]);

const ASSISTANT_META_RE = /^(?:what\s+can\s+you|what\s+do\s+you|how\s+can\s+you|can\s+you\s+(?:help|talk|chat|do|create|make|write|generate|tell\s+me\s+a\s+(?:story|joke))|help\s+me\s+|create\s+a\s+|write\s+a\s+|make\s+a\s+|are\s+you|do\s+you\s+(?:have|like|feel|remember|think)|how\s+(?:are|do)\s+you|why\s+(?:are|do)\s+you)\b/i;

function shouldSkipSearch(question) {
  const q = question.toLowerCase().replace(/[^a-z0-9\s]/g, "").trim();
  if (!q || SKIP_EXACT.has(q)) return true;
  if (/(who are you|your name|who made you|who created you|who built you|lemmy|lemai|lemhand)/.test(q)) {
    return true;
  }
  // Creative/task prompts ("create a quiz", "write a story", "help me study") should NOT search Wikipedia
  if (/^(?:can\s+you\s+)?(?:help\s+me\s+|create\s+a\s+|make\s+a\s+|write\s+a\s+|generate\s+a\s+|give\s+me\s+a\s+quiz)/i.test(q)) {
    return true;
  }
  const toks = contentTokens(question);
  if (ASSISTANT_META_RE.test(q) && toks.length <= 2) {
    return true;
  }
  return false;
}

const FOLLOWUP_RE = /\b(he|him|his|she|her|hers|it|its|they|them|their|there|that|more|else|again)\b/i;

const wikiCache = new Map();

export function cleanAscii(text) {
  return String(text || "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[^\n\x20-\x7e]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function contentTokens(text) {
  return (String(text || "").toLowerCase().match(/[a-z0-9]+/g) || [])
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

// ---------------------------------------------------------------- 1. Safe Exact Math & Unit Converter
function evalArithmeticTokens(expr) {
  // Recursive-descent parser supporting +, -, *, /, ^, parentheses, unary minus (zero eval!)
  const tokens = [];
  let i = 0;
  const s = expr.replace(/\s+/g, "");
  while (i < s.length) {
    const ch = s[i];
    if ("+-*/^()".includes(ch)) {
      tokens.push(ch);
      i++;
    } else if ((ch >= "0" && ch <= "9") || ch === ".") {
      let num = "";
      while (i < s.length && ((s[i] >= "0" && s[i] <= "9") || s[i] === ".")) num += s[i++];
      if (num.split(".").length > 2) return null;
      tokens.push(Number(num));
    } else {
      return null;
    }
  }
  if (!tokens.length) return null;

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpr() {
    let val = parseTerm();
    if (val === null) return null;
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const rhs = parseTerm();
      if (rhs === null) return null;
      val = op === "+" ? val + rhs : val - rhs;
    }
    return val;
  }
  function parseTerm() {
    let val = parsePower();
    if (val === null) return null;
    while (peek() === "*" || peek() === "/") {
      const op = consume();
      const rhs = parsePower();
      if (rhs === null) return null;
      if (op === "/" && rhs === 0) return Infinity;
      val = op === "*" ? val * rhs : val / rhs;
    }
    return val;
  }
  function parsePower() {
    let val = parseUnary();
    if (val === null) return null;
    if (peek() === "^") {
      consume();
      const exp = parsePower();
      if (exp === null) return null;
      val = Math.pow(val, exp);
    }
    return val;
  }
  function parseUnary() {
    if (peek() === "-") { consume(); const v = parseUnary(); return v === null ? null : -v; }
    if (peek() === "+") { consume(); return parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary() {
    const t = peek();
    if (typeof t === "number") { consume(); return t; }
    if (t === "(") {
      consume();
      const v = parseExpr();
      if (peek() !== ")") return null;
      consume();
      return v;
    }
    return null;
  }

  const res = parseExpr();
  if (res === null || pos !== tokens.length || !Number.isFinite(res)) return null;
  return res;
}

function fmtNum(n) {
  if (Math.abs(n - Math.round(n)) < 1e-10) return String(Math.round(n));
  return Number(n.toFixed(6)).toString();
}

export function trySolveMath(question) {
  const q = question.trim();
  const low = q.toLowerCase().replace(/[?!]+$/g, "").trim();

  // Unit conversions
  const unitM = low.match(/(-?\d+(?:\.\d+)?)\s*(?:degrees?\s*)?(f|fahrenheit|c|celsius|miles?|mi|km|kilometers?|lbs?|pounds?|kg|kilograms?|feet|ft|cm|inches?|in)\s+(?:to|in)\s+(f|fahrenheit|c|celsius|miles?|mi|km|kilometers?|lbs?|pounds?|kg|kilograms?|feet|ft|cm|inches?|in)\b/);
  if (unitM) {
    const v = Number(unitM[1]);
    const u1 = unitM[2][0], u2 = unitM[3][0];
    let ans = null, label = "";
    if ((unitM[2].startsWith("f") && unitM[3].startsWith("c")) && unitM[2] !== "ft" && unitM[2] !== "feet") {
      ans = ((v - 32) * 5) / 9; label = `${v}°F = ${fmtNum(ans)}°C`;
    } else if (unitM[2].startsWith("c") && unitM[3].startsWith("f")) {
      ans = (v * 9) / 5 + 32; label = `${v}°C = ${fmtNum(ans)}°F`;
    } else if ((unitM[2].startsWith("mi")) && unitM[3].startsWith("k")) {
      ans = v * 1.609344; label = `${v} miles = ${fmtNum(ans)} km`;
    } else if (unitM[2].startsWith("k") && unitM[3].startsWith("mi")) {
      ans = v / 1.609344; label = `${v} km = ${fmtNum(ans)} miles`;
    } else if ((unitM[2].startsWith("lb") || unitM[2].startsWith("pound")) && unitM[3].startsWith("kg")) {
      ans = v * 0.45359237; label = `${v} lbs = ${fmtNum(ans)} kg`;
    } else if (unitM[2].startsWith("kg") && (unitM[3].startsWith("lb") || unitM[3].startsWith("pound"))) {
      ans = v / 0.45359237; label = `${v} kg = ${fmtNum(ans)} lbs`;
    } else if ((unitM[2] === "ft" || unitM[2] === "feet") && unitM[3] === "cm") {
      ans = v * 30.48; label = `${v} ft = ${fmtNum(ans)} cm`;
    }
    if (ans !== null) {
      return { tool: "Calculator", badge: label, answer: label, summary: label };
    }
  }

  // Percentage: "15% of 80" or "what is 20 percent of 150"
  const pctM = low.match(/(-?\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+(-?\d+(?:\.\d+)?)/);
  if (pctM) {
    const a = Number(pctM[1]), b = Number(pctM[2]);
    const res = fmtNum((a / 100) * b);
    return {
      tool: "Calculator",
      badge: `${a}% of ${b} = ${res}`,
      answer: `${a}% of ${b} is ${res}.`,
      summary: `${a}% of ${b} = ${res}`,
    };
  }

  // Square root: "square root of 144" / "sqrt(144)"
  const sqrtM = low.match(/(?:square\s+root\s+of|sqrt\s*\(?)\s*(\d+(?:\.\d+)?)\)?/);
  if (sqrtM) {
    const n = Number(sqrtM[1]);
    const res = fmtNum(Math.sqrt(n));
    return {
      tool: "Calculator",
      badge: `sqrt(${n}) = ${res}`,
      answer: `The square root of ${n} is ${res}.`,
      summary: `sqrt(${n}) = ${res}`,
    };
  }

  // Half / double / squared
  const sqM = low.match(/(-?\d+(?:\.\d+)?)\s+squared\b/);
  if (sqM) {
    const n = Number(sqM[1]);
    const res = fmtNum(n * n);
    return { tool: "Calculator", badge: `${n}^2 = ${res}`, answer: `${n} squared is ${res}.`, summary: `${n}^2 = ${res}` };
  }

  // General arithmetic expression (with word operators normalized)
  let expr = low
    .replace(/^(?:hey\s+lemmy[,\s]+|lemmy[,\s]+)?(?:calculate|compute|solve|evaluate|what\s+is|what's|whats|how\s+much\s+is)\s+/i, "")
    .replace(/\bplus\b/g, "+")
    .replace(/\bminus\b/g, "-")
    .replace(/\b(?:times|multiplied\s+by)\b/g, "*")
    .replace(/\b(?:divided\s+by|over)\b/g, "/")
    .replace(/\bto\s+the\s+power\s+of\b/g, "^")
    .replace(/(\d)\s*[x×]\s*(\d)/g, "$1 * $2")
    .replace(/÷/g, "/")
    .replace(/=/g, "")
    .trim();

  if (/^[\d.+\-*/^()\s]+$/.test(expr) && /[+\-*/^]/.test(expr) && /\d/.test(expr)) {
    const val = evalArithmeticTokens(expr);
    if (val !== null) {
      const prettyExpr = expr.replace(/\s*([+\-*/^])\s*/g, " $1 ").replace(/\s+/g, " ").trim();
      const res = fmtNum(val);
      return {
        tool: "Calculator",
        badge: `${prettyExpr} = ${res}`,
        answer: `${prettyExpr} = ${res}.`,
        summary: `${prettyExpr} = ${res}`,
      };
    }
  }
  return null;
}

// ---------------------------------------------------------------- 2. Live Open-Meteo Weather
const WMO_CODES = {
  0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
  45: "Foggy", 48: "Icy fog", 51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle",
  61: "Light rain", 63: "Rain", 65: "Heavy rain", 71: "Light snow", 73: "Snow",
  75: "Heavy snow", 80: "Rain showers", 81: "Moderate showers", 82: "Heavy showers",
  95: "Thunderstorm",
};

export async function tryFetchWeather(question, lastTopic = "") {
  const m = question.match(/\b(?:weather|temperature|forecast)\s+(?:in|for|at)\s+([A-Za-z0-9\s,.'-]{2,48})/i);
  let place = m ? m[1].replace(/[?!.\s]+$/, "").trim() : "";
  if (!place && /\b(?:weather|temperature)\b/i.test(question) && /\b(there|it)\b/i.test(question) && lastTopic) {
    place = lastTopic;
  }
  if (!place) return null;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const gUrl = "https://geocoding-api.open-meteo.com/v1/search?" + new URLSearchParams({
      name: place, count: "1", language: "en", format: "json",
    });
    const gRes = await fetch(gUrl, { signal: ctrl.signal });
    if (!gRes.ok) return null;
    const gData = await gRes.json();
    const loc = gData?.results?.[0];
    if (!loc) return null;

    const wUrl = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({
      latitude: String(loc.latitude),
      longitude: String(loc.longitude),
      current: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m",
      temperature_unit: "fahrenheit",
      wind_speed_unit: "mph",
    });
    const wRes = await fetch(wUrl, { signal: ctrl.signal });
    if (!wRes.ok) return null;
    const wData = await wRes.json();
    const cur = wData?.current;
    if (!cur) return null;

    const f = Math.round(cur.temperature_2m);
    const c = Math.round(((cur.temperature_2m - 32) * 5) / 9);
    const cond = WMO_CODES[cur.weather_code] || "Current conditions";
    const wind = Math.round(cur.wind_speed_10m);
    const locLabel = [loc.name, loc.admin1, loc.country].filter(Boolean).slice(0, 2).join(", ");
    const badge = `${locLabel}: ${f}°F (${c}°C) • ${cond} • Wind ${wind} mph`;
    return {
      tool: "Weather",
      topic: locLabel,
      badge,
      answer: `Right now in ${locLabel}, it's ${f}°F (${c}°C) with ${cond.toLowerCase()} and ${wind} mph winds.`,
      summary: badge,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- 3. Wiktionary Definitions
async function tryFetchDefinition(question) {
  const m = question.match(/^(?:please\s+)?(?:define\s+|what\s+does\s+|what\s+is\s+the\s+(?:definition|meaning)\s+of\s+)["']?([A-Za-z\-]{2,32})["']?(?:\s+mean)?[?!.\s]*$/i);
  if (!m) return null;
  const word = m[1].toLowerCase();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const url = "https://en.wiktionary.org/w/api.php?" + new URLSearchParams({
      action: "query", prop: "extracts", explaintext: "1", exchars: "1200",
      titles: word, format: "json", origin: "*",
    });
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    const pages = data?.query?.pages || {};
    let extract = "";
    for (const p of Object.values(pages)) {
      if (p?.extract) { extract = p.extract; break; }
    }
    if (!extract) return null;
    // Pull the English section's first clean definition lines
    const engSec = extract.split(/==\s*English\s*==/i)[1] || extract;
    const lines = engSec
      .split("\n")
      .map((l) => cleanAscii(l))
      .filter((l) => l.length >= 18 && !l.startsWith("=") && !/^pronunciation|etymology|synonyms|antonyms/i.test(l));
    const snippet = lines.slice(0, 2).join(" ");
    if (snippet.length < 20) return null;
    return {
      source: `Wiktionary: ${word}`,
      topic: word,
      summary: `${word}: ${snippet.slice(0, 360)}`,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- 4. Smart Multi-Section Wikipedia + Simple Wikipedia
function extractCoreQuery(question) {
  let q = question.trim().replace(/[?!.\s]+$/, "");
  q = q.replace(/\s+and\s+(?:where|when|what|how|why|who)\b.*$/i, "").trim();
  const stripped = q.replace(
    /^(?:(?:hey\s+lemmy|hi\s+lemmy|lemmy|so|well|wait|ok|okay)[,\s]+)*(?:can\s+you\s+tell\s+me\s+|do\s+you\s+know\s+|what\s+can\s+(?:i|you|we)\s+do\s+(?:in|at|near)\s+|what\s+things\s+(?:are\s+there\s+)?to\s+do\s+(?:in|at)\s+|what\s+trains?\s+can\s+(?:i|you)\s+take\s+(?:at|from|to)\s+|what\s+(?:is|are)\s+the\s+best\s+(?:things|places|food|foods)\s+(?:in|to\s+try\s+in)\s+|what\s+is\s+the\s+|what's\s+the\s+|what\s+is\s+|what's\s+|what\s+are\s+|who\s+is\s+the\s+|who's\s+the\s+|who\s+is\s+|who\s+was\s+|where\s+is\s+the\s+|where\s+is\s+|where's\s+|where\s+does\s+|when\s+was\s+the\s+|when\s+was\s+|tell\s+me\s+about\s+(?:the\s+)?|explain\s+(?:the\s+)?)/i,
    ""
  ).trim();
  return stripped.length >= 2 ? stripped : contentTokens(question).slice(0, 6).join(" ");
}

function selectBestParagraphs(fullExtract, question, maxChars) {
  const paras = fullExtract
    .split(/\n+/)
    .map((p) => cleanAscii(p))
    .filter((p) => p.length >= 45 && !p.startsWith("=="));
  if (!paras.length) return "";

  const qToks = new Set(contentTokens(question));
  // Always take a crisp 1-sentence intro anchor + the highest-scoring question-specific paragraph!
  const introSents = paras[0].split(/(?<=[.!?])\s+/);
  const introAnchor = introSents[0] || paras[0].slice(0, 200);

  let bestPara = "";
  let bestScore = -1;
  for (let i = 1; i < paras.length; i++) {
    const pToks = new Set(contentTokens(paras[i]));
    let hits = 0;
    for (const t of qToks) if (pToks.has(t)) hits++;
    const score = hits / Math.max(1, Math.pow(qToks.size, 0.6));
    if (score > bestScore && hits >= 1) {
      bestScore = score;
      bestPara = paras[i];
    }
  }

  let combined = introAnchor;
  if (bestPara && bestScore >= 0.35 && combined.length + 60 < maxChars) {
    const bSents = bestPara.split(/(?<=[.!?])\s+/);
    for (const s of bSents) {
      if (combined.length + s.length + 1 <= maxChars) {
        combined += " " + s;
      } else {
        break;
      }
    }
  } else {
    for (let i = 1; i < introSents.length; i++) {
      if (combined.length + introSents[i].length + 1 <= maxChars) {
        combined += " " + introSents[i];
      } else {
        break;
      }
    }
  }
  return combined.length <= maxChars ? combined : combined.slice(0, maxChars).replace(/\s+\S*$/, "") + ".";
}

async function fetchWikiSite(host, query, fullQuestion, maxChars, signal) {
  const sUrl = `https://${host}/w/api.php?` + new URLSearchParams({
    action: "query", list: "search", srsearch: query, srlimit: "2", format: "json", origin: "*",
  });
  const sRes = await fetch(sUrl, { signal });
  if (!sRes.ok) return null;
  const sData = await sRes.json();
  const hits = sData?.query?.search || [];
  if (!hits.length) return null;

  const title = hits[0].title;
  const eUrl = `https://${host}/w/api.php?` + new URLSearchParams({
    action: "query", prop: "extracts", explaintext: "1", exchars: "10000", redirects: "1",
    titles: title, format: "json", origin: "*",
  });
  const eRes = await fetch(eUrl, { signal });
  if (!eRes.ok) return null;
  const eData = await eRes.json();
  const pages = eData?.query?.pages || {};
  let extract = "";
  for (const p of Object.values(pages)) {
    if (p?.extract) { extract = p.extract; break; }
  }
  if (!extract || extract.length < 40) return null;
  const summary = selectBestParagraphs(extract, fullQuestion, maxChars);
  if (summary.length < 30) return null;
  const label = host.startsWith("simple.") ? `Simple Wikipedia: ${title}` : `Wikipedia: ${title}`;
  return { source: label, topic: title, summary };
}

export async function lookupOnlineFacts(question, lastTopic = "", maxChars = 420) {
  if (shouldSkipSearch(question)) return null;

  // 1. Check Wiktionary for explicit definition queries
  const def = await tryFetchDefinition(question);
  if (def) return def;

  // 2. Resolve follow-up questions against lastTopic instead of searching random pronouns!
  const qToks = contentTokens(question);
  const isFollowup = Boolean(lastTopic) && (
    (FOLLOWUP_RE.test(question) && qToks.length <= 4 && !/[A-Z][a-z]+/.test(question.slice(1)))
  );
  // If there are zero real content words (e.g. "What can you do?") and it's not a follow-up, skip Wikipedia!
  if (qToks.length === 0 && !isFollowup) return null;

  let searchQuery = isFollowup ? lastTopic : extractCoreQuery(question);
  if (!searchQuery || searchQuery.length < 2) return null;
  if (!isFollowup && contentTokens(searchQuery).length === 0) return null;

  const key = `${searchQuery.toLowerCase()}|${question.toLowerCase()}|${maxChars}`;
  if (wikiCache.has(key)) return wikiCache.get(key);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    // Try Simple English Wikipedia first for concise "what is / explain" questions (clearer for small models!),
    // otherwise full multi-section English Wikipedia
    const preferSimple = /^(?:what\s+is|what\s+are|explain)\b/i.test(question.trim()) && !isFollowup;
    let res = null;
    if (preferSimple) {
      res = await fetchWikiSite("simple.wikipedia.org", searchQuery, question, maxChars, ctrl.signal);
    }
    if (!res) {
      res = await fetchWikiSite("en.wikipedia.org", searchQuery, question, maxChars, ctrl.signal);
    }
    // Relevance guard: verify the Wikipedia title or opening sentence actually matches the user's topic tokens
    if (res && !isFollowup && qToks.length > 0) {
      const titleLow = res.topic.toLowerCase();
      const firstSentLow = (res.summary.split(/(?<=[.!?])\s+/)[0] || "").toLowerCase();
      const titleHit = qToks.some((t) => titleLow.includes(t) || (t.length > 4 && titleLow.includes(t.slice(0, -1))));
      const introHits = qToks.filter((t) => firstSentLow.includes(t)).length;
      if (!titleHit && introHits < Math.min(2, qToks.length)) {
        res = null;
      }
    }
    // Avoid bogus song/album coincidences for ordinary questions
    if (res && !/\b(song|album|band|singer|music|single|track)\b/i.test(question)) {
      if (/\bis a song\b|\bis a single\b|\bis an album\b/i.test(res.summary) && qToks.length <= 2) {
        res = null;
      }
    }
    wikiCache.set(key, res);
    return res;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
