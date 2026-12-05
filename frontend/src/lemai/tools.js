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

// ---------------------------------------------------------------- 4. Real Multi-Source Web Search (DuckDuckGo + Deep Multi-Page/Table/List Search)
const LIST_QUERY_RE = /\b(list\b|all\s+\d+|all\s+the\b|name\s+(?:all|the)\b|what\s+are\s+(?:all\s+)?the\s+\d+|what\s+are\s+the\s+(?:50|fifty|seven|7|eight|8|nine|9|ten|10|twelve|12)|50\s+(?:us\s+|u\.s\.\s+)?states|fifty\s+states|planets\s+in|continents|oceans|wonders\s+of|presidents\s+of|countries\s+in|elements\s+in|amendments)\b/i;

function extractCoreQuery(question) {
  let q = question.trim().replace(/[?!.\s]+$/, "");
  q = q.replace(/\s+and\s+(?:where|when|what|how|why|who)\b.*$/i, "").trim();
  const stripped = q.replace(
    /^(?:(?:hey\s+lemmy|hi\s+lemmy|lemmy|lemai|so|well|wait|ok|okay)[,\s]+)*(?:can\s+you\s+(?:tell\s+me|list|name|search(?:\s+for)?|look\s+up|find)\s+|please\s+(?:list|name|tell\s+me)\s+|list\s+(?:all\s+)?(?:the\s+)?|name\s+(?:all\s+)?(?:the\s+)?|search\s+(?:the\s+web\s+for\s+|for\s+)?|do\s+you\s+know\s+|what\s+can\s+(?:i|you|we)\s+do\s+(?:in|at|near)\s+|what\s+things\s+(?:are\s+there\s+)?to\s+do\s+(?:in|at)\s+|what\s+(?:is|are)\s+the\s+best\s+(?:things|places|food|foods)\s+(?:in|to\s+try\s+in)\s+|what\s+is\s+the\s+|what's\s+the\s+|what\s+is\s+|what's\s+|what\s+are\s+(?:all\s+)?(?:the\s+)?|who\s+is\s+the\s+|who's\s+the\s+|who\s+is\s+|who\s+was\s+|where\s+is\s+the\s+|where\s+is\s+|where's\s+|where\s+does\s+|when\s+was\s+the\s+|when\s+was\s+|tell\s+me\s+(?:all\s+)?(?:about\s+)?(?:the\s+)?|explain\s+(?:the\s+)?)/i,
    ""
  ).trim();
  return stripped.length >= 2 ? stripped : contentTokens(question).slice(0, 6).join(" ");
}

function stripHtmlTags(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ndash;|&mdash;/gi, "-")
    .replace(/\[[^\]]+\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractItemsFromWikiHtml(html, expectedCount = 0) {
  const candidates = [];

  // 1. Parse wikitable rows (e.g., 50 US states, countries, presidents, planets)
  const tables = html.match(/<table[^>]*wikitable[^>]*>[\s\S]*?<\/table>/gi) || [];
  for (const tbl of tables.slice(0, 4)) {
    const rows = tbl.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    const items = [];
    for (const row of rows) {
      // Prefer <th scope="row"> (standard Wikipedia data table row label)
      let cell = row.match(/<th[^>]*scope=["']row["'][^>]*>([\s\S]*?)<\/th>/i)?.[1];
      if (!cell) {
        // Fallback: first <td> with a link (skip header rows with only <th>)
        if (!/<td[\s>]/i.test(row)) continue;
        const tds = row.match(/<td[^>]*>([\s\S]*?)<\/td>/gi) || [];
        for (const td of tds.slice(0, 2)) {
          const link = td.match(/<a[^>]*title=["'][^"']+["'][^>]*>([\s\S]*?)<\/a>/i)?.[1];
          if (link && stripHtmlTags(link).length >= 2 && !/^\d+$/.test(stripHtmlTags(link))) {
            cell = link;
            break;
          }
        }
      }
      if (!cell) continue;
      // Extract clean primary name (strip parenthetical notes / footnotes)
      let name = stripHtmlTags(cell).replace(/\s*\([^)]*\)\s*/g, " ").replace(/[*†‡]+/g, "").trim();
      if (name.length >= 2 && name.length <= 55 && !/^(name|state|country|flag|map|total|rank|no\.?|#)$/i.test(name)) {
        if (!items.includes(name)) items.push(name);
      }
    }
    if (items.length >= 4) candidates.push(items);
  }

  // 2. Also parse ordered/unordered lists inside main content (e.g., 7 Wonders, Planets, Continents)
  const lists = html.match(/<(?:ol|ul)[^>]*>[\s\S]*?<\/(?:ol|ul)>/gi) || [];
  for (const lst of lists.slice(0, 12)) {
    if (/toc|navbox|reflist|references|mw-editsection/i.test(lst)) continue;
    const lis = lst.match(/<li[^>]*>([\s\S]*?)<\/li>/gi) || [];
    const items = [];
    for (const li of lis) {
      const lead = li.match(/<(?:b|strong|a)[^>]*>([\s\S]*?)<\/(?:b|strong|a)>/i)?.[1] || li;
      const name = stripHtmlTags(lead).split(/[:(–—-]/)[0].trim();
      if (name.length >= 2 && name.length <= 60 && !/^(see also|references|external links|notes|edit)$/i.test(name)) {
        if (!items.includes(name)) items.push(name);
      }
    }
    if (items.length >= 4 && items.length <= 65) candidates.push(items);
  }

  if (!candidates.length) return null;
  if (expectedCount > 0) {
    // Pick the candidate closest to expectedCount (e.g. 50 for "50 states"!)
    candidates.sort((a, b) => Math.abs(a.length - expectedCount) - Math.abs(b.length - expectedCount));
    const best = candidates[0];
    if (Math.abs(best.length - expectedCount) <= Math.max(3, Math.round(expectedCount * 0.15))) {
      return best.slice(0, expectedCount);
    }
  }
  // Prefer lists with 5..55 items
  const reasonable = candidates.filter((c) => c.length >= 5 && c.length <= 55);
  return (reasonable[0] || candidates[0]).slice(0, 60);
}

async function tryFetchStructuredWebList(question, coreQuery, signal) {
  const low = question.toLowerCase();
  const numM = low.match(/\b(\d{1,3})\b/);
  let expectedCount = numM ? Number(numM[1]) : 0;
  if (/\bfifty\b/.test(low)) expectedCount = 50;
  else if (/\bseven\b/.test(low)) expectedCount = 7;
  else if (/\beight\b/.test(low)) expectedCount = 8;

  // Map common list queries to their cleanest Wikipedia list page query
  let listSearch = `List of ${coreQuery}`;
  if (/\b(50|fifty)\s*(?:u\.?s\.?a?\.?\s*|united\s+states\s+|american\s+)?states\b/i.test(low) || /^states\s+of\s+(?:the\s+)?(?:us|usa|united\s+states)/i.test(coreQuery)) {
    listSearch = "List of states and territories of the United States";
    expectedCount = 50;
  } else if (/\bplanets\b/i.test(low)) {
    listSearch = "Solar System planets";
    expectedCount = expectedCount || 8;
  } else if (/\b7\s+wonders|seven\s+wonders/i.test(low)) {
    listSearch = /\bmodern|new\b/i.test(low) ? "New 7 Wonders of the World" : "Seven Wonders of the Ancient World";
    expectedCount = 7;
  } else if (/\bcontinents\b/i.test(low)) {
    listSearch = "Continent";
    expectedCount = 7;
  }

  const sUrl = `https://en.wikipedia.org/w/api.php?` + new URLSearchParams({
    action: "query", list: "search", srsearch: listSearch, srlimit: "3", format: "json", origin: "*",
  });
  const sRes = await fetch(sUrl, { signal });
  if (!sRes.ok) return null;
  const sData = await sRes.json();
  const hits = sData?.query?.search || [];
  if (!hits.length) return null;

  for (const hit of hits.slice(0, 2)) {
    const pUrl = `https://en.wikipedia.org/w/api.php?` + new URLSearchParams({
      action: "parse", page: hit.title, prop: "text", redirects: "1", format: "json", origin: "*",
    });
    const pRes = await fetch(pUrl, { signal });
    if (!pRes.ok) continue;
    const pData = await pRes.json();
    const html = pData?.parse?.text?.["*"];
    if (!html) continue;

    const items = extractItemsFromWikiHtml(html, expectedCount);
    if (items && items.length >= 4) {
      const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(hit.title.replace(/ /g, "_"))}`;
      const numbered = items.length <= 15
        ? items.map((it, i) => `${i + 1}. ${it}`).join("\n")
        : items.map((it, i) => `${i + 1}. ${it}`).join(", ");
      const cleanLabel = coreQuery.replace(new RegExp(`^${items.length}\\s+`, "i"), "").trim() || coreQuery;
      const directAnswer = `Here are the ${items.length} ${cleanLabel}:\n\n${numbered}`;
      return {
        source: `Web Search: ${hit.title}`,
        topic: hit.title,
        summary: `Complete list (${items.length} items) extracted from ${hit.title}: ${items.slice(0, 12).join(", ")}${items.length > 12 ? ", ..." : ""}`,
        directAnswer,
        sources: [{ title: hit.title, url, snippet: `${items.length} items extracted` }],
      };
    }
  }
  return null;
}

async function fetchDuckDuckGo(query, signal) {
  try {
    const u = `https://api.duckduckgo.com/?` + new URLSearchParams({
      q: query, format: "json", no_html: "1", skip_disambig: "1",
    });
    const r = await fetch(u, { signal });
    if (!r.ok) return null;
    const d = await r.json();
    const parts = [];
    if (d.Answer) parts.push(cleanAscii(d.Answer));
    if (d.AbstractText) parts.push(cleanAscii(d.AbstractText));
    if (!parts.length && Array.isArray(d.RelatedTopics)) {
      for (const rt of d.RelatedTopics.slice(0, 3)) {
        if (rt?.Text) parts.push(cleanAscii(rt.Text));
      }
    }
    if (!parts.length) return null;
    return {
      title: d.Heading || query,
      url: d.AbstractURL || `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
      text: parts.join(" "),
      sourceName: d.AbstractSource || "DuckDuckGo",
    };
  } catch {
    return null;
  }
}

function selectBestParagraphs(fullExtract, question, maxChars) {
  const paras = fullExtract
    .split(/\n+/)
    .map((p) => cleanAscii(p))
    .filter((p) => p.length >= 35 && !p.startsWith("=="));
  if (!paras.length) return "";

  const qToks = new Set(contentTokens(question));
  const introSents = paras[0].split(/(?<=[.!?])\s+/);
  const introAnchor = introSents[0] || paras[0].slice(0, 220);

  // Rank ALL sections/paragraphs by relevance to the user's question (not just intro!)
  const scored = [];
  for (let i = 1; i < paras.length; i++) {
    const pToks = new Set(contentTokens(paras[i]));
    let hits = 0;
    for (const t of qToks) if (pToks.has(t)) hits++;
    const score = hits / Math.max(1, Math.pow(qToks.size, 0.55));
    if (hits >= 1) scored.push({ score, text: paras[i] });
  }
  scored.sort((a, b) => b.score - a.score);

  let combined = introAnchor;
  if (scored.length && scored[0].score >= 0.3 && combined.length + 60 < maxChars) {
    for (const item of scored.slice(0, 2)) {
      const sents = item.text.split(/(?<=[.!?])\s+/);
      for (const s of sents) {
        if (combined.length + s.length + 1 <= maxChars) {
          combined += " " + s;
        } else {
          break;
        }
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

async function fetchDeepWebResults(query, fullQuestion, maxChars, signal) {
  const sUrl = `https://en.wikipedia.org/w/api.php?` + new URLSearchParams({
    action: "query", list: "search", srsearch: query, srlimit: "4", format: "json", origin: "*",
  });
  const sRes = await fetch(sUrl, { signal });
  if (!sRes.ok) return null;
  const sData = await sRes.json();
  const hits = sData?.query?.search || [];
  if (!hits.length) return null;

  // Fetch extracts for top 2 matching pages in a single batched API call
  const topTitles = hits.slice(0, 2).map((h) => h.title);
  const eUrl = `https://en.wikipedia.org/w/api.php?` + new URLSearchParams({
    action: "query", prop: "extracts", explaintext: "1", exchars: "14000", redirects: "1",
    titles: topTitles.join("|"), format: "json", origin: "*",
  });
  const eRes = await fetch(eUrl, { signal });
  if (!eRes.ok) return null;
  const eData = await eRes.json();
  const pages = Object.values(eData?.query?.pages || {}).filter((p) => p?.extract && p.extract.length >= 40);
  if (!pages.length) return null;

  // Pick best primary page matching query tokens
  const qToks = contentTokens(fullQuestion);
  pages.sort((a, b) => {
    const sa = qToks.filter((t) => a.title.toLowerCase().includes(t)).length;
    const sb = qToks.filter((t) => b.title.toLowerCase().includes(t)).length;
    return sb - sa;
  });

  const primary = pages[0];
  const primaryBudget = pages.length > 1 ? Math.round(maxChars * 0.72) : maxChars;
  let combined = selectBestParagraphs(primary.extract, fullQuestion, primaryBudget);

  const sources = [];
  for (const h of hits.slice(0, 3)) {
    sources.push({
      title: h.title,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, "_"))}`,
      snippet: stripHtmlTags(h.snippet || "").slice(0, 140),
    });
  }

  // Add second source perspective if room remains
  if (pages.length > 1 && combined.length + 80 < maxChars) {
    const secText = selectBestParagraphs(pages[1].extract, fullQuestion, maxChars - combined.length - 10);
    if (secText.length > 40) {
      combined += " " + secText;
    }
  }

  if (combined.length < 30) return null;
  return {
    source: `Web Search (${sources.length} sources)`,
    topic: primary.title,
    summary: combined.slice(0, maxChars),
    sources,
  };
}

export async function lookupOnlineFacts(question, lastTopic = "", maxChars = 640) {
  if (shouldSkipSearch(question)) return null;

  // 1. Check Wiktionary for explicit definition queries
  const def = await tryFetchDefinition(question);
  if (def) return def;

  // 2. Resolve follow-up questions against lastTopic
  const qToks = contentTokens(question);
  const isFollowup = Boolean(lastTopic) && (
    FOLLOWUP_RE.test(question) && qToks.length <= 4 && !/[A-Z][a-z]+/.test(question.slice(1))
  );
  if (qToks.length === 0 && !isFollowup) return null;

  const searchQuery = isFollowup ? lastTopic : extractCoreQuery(question);
  if (!searchQuery || searchQuery.length < 2) return null;
  if (!isFollowup && contentTokens(searchQuery).length === 0) return null;

  const key = `${searchQuery.toLowerCase()}|${question.toLowerCase()}|${maxChars}`;
  if (wikiCache.has(key)) return wikiCache.get(key);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    // 3. Structured List / Table Web Extraction (e.g. "the 50 states", "all planets", "7 wonders")
    if (LIST_QUERY_RE.test(question)) {
      const listRes = await tryFetchStructuredWebList(question, searchQuery, ctrl.signal);
      if (listRes) {
        wikiCache.set(key, listRes);
        return listRes;
      }
    }

    // 4. Parallel Multi-Source Web Search: DuckDuckGo Instant Answer + Deep Multi-Page Search
    const [ddgRes, deepRes] = await Promise.all([
      fetchDuckDuckGo(searchQuery, ctrl.signal),
      fetchDeepWebResults(searchQuery, question, maxChars, ctrl.signal),
    ]);

    let res = deepRes;
    if (res && ddgRes && ddgRes.text) {
      if (!res.sources.some((s) => s.url === ddgRes.url)) {
        res.sources.unshift({ title: `${ddgRes.sourceName}: ${ddgRes.title}`, url: ddgRes.url, snippet: ddgRes.text.slice(0, 140) });
      }
      if (ddgRes.text.length > 30 && !res.summary.includes(ddgRes.text.slice(0, 40))) {
        res.summary = (ddgRes.text.slice(0, 240) + " " + res.summary).slice(0, maxChars);
      }
      res.source = `Web Search (${res.sources.length} sources)`;
    } else if (!res && ddgRes) {
      res = {
        source: `Web Search (${ddgRes.sourceName})`,
        topic: ddgRes.title,
        summary: ddgRes.text.slice(0, maxChars),
        sources: [{ title: ddgRes.title, url: ddgRes.url, snippet: ddgRes.text.slice(0, 140) }],
      };
    }

    // Relevance guard
    if (res && !isFollowup && qToks.length > 0) {
      const titleLow = res.topic.toLowerCase();
      const sumLow = res.summary.toLowerCase();
      const titleHit = qToks.some((t) => titleLow.includes(t) || (t.length > 4 && titleLow.includes(t.slice(0, -1))));
      const sumHits = qToks.filter((t) => sumLow.includes(t)).length;
      if (!titleHit && sumHits < Math.min(2, qToks.length)) {
        res = null;
      }
    }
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
