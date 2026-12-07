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
  // German stopwords
  "der","die","das","ein","eine","einen","einem","einer","und","oder","aber","ist","sind",
  "war","waren","wird","werden","wurde","wurden","kann","kannst","was","wer","wie","wo","wann",
  "warum","wieso","welche","welcher","welches","mit","von","für","auf","aus","bei","nach","über",
  "unter","ich","du","er","sie","es","wir","ihr","mir","mich","dir","dich","bitte","erkläre",
  // Spanish stopwords
  "el","la","los","las","un","una","unos","unas","y","o","pero","es","son","era","fue","fueron",
  "ser","estar","está","están","qué","que","quién","quien","cómo","como","dónde","donde","cuándo",
  "cuando","cuál","cual","por","para","con","sin","sobre","entre","de","del","en","al","me","te",
  "se","nos","mi","tu","su","por favor","explica","dime","cuéntame",
]);

export function detectQueryLanguage(text) {
  const s = String(text || "");
  const low = s.toLowerCase();
  // Spanish strong markers
  if (/[¿¡ñ]/i.test(s) || /\b(qué|cuándo|dónde|quién|cómo|cuál|cuáles|explica|cuéntame|dime|salió|lanzó|español|españa|méxico|capital\s+de)\b/i.test(low)) {
    return "es";
  }
  // German strong markers
  if (/[äöüß]/i.test(s) || /\b(wann\s+wurde|was\s+ist|was\s+sind|wer\s+ist|wer\s+war|wo\s+ist|wo\s+liegt|wie\s+hoch|wie\s+viele|warum|erkläre|erzähl|hauptstadt|erschien|veröffentlicht|deutsch|deutschland|österreich|schweiz)\b/i.test(low)) {
    return "de";
  }
  return "en";
}

const SKIP_EXACT = new Set([
  "hi", "hey", "hello", "yo", "sup", "thanks", "thank you", "ok", "okay", "cool",
  "nice", "bye", "goodbye", "good morning", "good night", "how are you",
  "who are you", "what is your name", "who made you", "who created you",
  "who built you", "hi lemmy", "hello lemmy", "hi lemai", "hello lemai",
  "what is your knowledge", "what do you know", "what can you do",
  "what can you help with", "how can you help", "how can you help me",
  "can you help me", "help me", "what do you do", "whats up", "how is it going",
  "tell me a joke", "tell me a story", "im bored", "i am bored",
  // German & Spanish greetings/identity
  "hallo", "hi", "servus", "moin", "guten tag", "guten morgen", "gute nacht", "danke", "tschüss",
  "wie geht es dir", "wie gehts", "wer bist du", "was kannst du", "was kannst du tun",
  "hola", "buenos días", "buenas tardes", "buenas noches", "gracias", "adiós",
  "cómo estás", "como estas", "quién eres", "quien eres", "qué puedes hacer", "que puedes hacer",
]);

const ASSISTANT_META_RE = /^(?:what\s+can\s+you|what\s+do\s+you|how\s+can\s+you|can\s+you\s+(?:help|talk|chat|do|create|make|write|generate|tell\s+me\s+a\s+(?:story|joke))|help\s+me\s+|create\s+a\s+|write\s+a\s+|make\s+a\s+|are\s+you|do\s+you\s+(?:have|like|feel|remember|think)|how\s+(?:are|do)\s+you|why\s+(?:are|do)\s+you|translate\b|übersetze\b|traduce\b|how\s+do\s+you\s+say\b|wie\s+sagt\s+man\b|cómo\s+se\s+dice\b)/i;

const CAPABILITY_OR_PERSONAL_RE = /^(?:(?:hey\s+lemai|hi\s+lemai|please|bitte|por\s+favor)[,\s]+)*(?:can\s+you|could\s+you|would\s+you|will\s+you|are\s+you\s+able\s+to|do\s+you\s+(?:support|allow|have\s+access|read|write|know\s+how\s+to|like|feel|remember|think)|kannst\s+du|könntest\s+du|puedes|podrías)\b/i;
const EXPLICIT_LOOKUP_RE = /\b(search(?:\s+the\s+web)?|look\s+up|find\s+(?:the\s+)?(?:release\s+date|price|cost|population|capital|winner|score|weather|facts?|info)|check\s+(?:the\s+)?(?:weather|web|online)|tell\s+me\s+(?:about|who|when|where|what\s+is))\b/i;
const WRITING_OR_ADVICE_RE = /^(?:(?:please|can\s+you|could\s+you)\s+)?(?:write|draft|compose|rewrite|rephrase|proofread|edit|summarize|plan|suggest|recommend|brainstorm|give\s+me\s+(?:\d+\s+)?(?:tips|ideas|advice|reasons|pros|examples|a\s+recipe|a\s+list\s+of\s+ideas|a\s+quiz)|how\s+(?:do\s+i|can\s+i|should\s+i|to)\s+|what\s+should\s+i\s+|should\s+i\s+)/i;

function shouldSkipSearch(question) {
  const q = question.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").trim();
  if (!q || SKIP_EXACT.has(q)) return true;

  // 1. LemHand / LemAI ecosystem & permissions — answered directly by trained model!
  if (/(who are you|your name|who made you|who created you|who built you|wer bist du|wie heißt du|quién eres|quien eres|lemmy|lemai|lemhand|lemword|lemsheet|lempresent|bustracker|quizzy|permissions|privacy mode|settings for nerds)/.test(q)) {
    return true;
  }

  // 2. Translation requests — answered natively by LemAI 2.0 Pro!
  if (/^(?:can\s+you\s+|please\s+|bitte\s+)?(?:translate|übersetze|traduce|how\s+do\s+you\s+say|wie\s+sagt\s+man|cómo\s+se\s+dice|como\s+se\s+dice)\b/i.test(q)) {
    return true;
  }

  // 2b. Google Drive / Google Doc commands (handled by gdrive.js — never search Wikipedia for "story"!)
  if (/\b(google\s+drive|gdrive|google\s+doc(?:s|ument)?)\b/i.test(q) && !EXPLICIT_LOOKUP_RE.test(q)) {
    return true;
  }

  // 3. Capability questions ("Can you do my taxes?", "Can you send an email?", "Can you help me study?")
  // Skip web search UNLESS the user explicitly asks to search/look up a fact!
  if (CAPABILITY_OR_PERSONAL_RE.test(q) && !EXPLICIT_LOOKUP_RE.test(q)) {
    return true;
  }

  // 4. Writing, creative, advice, everyday how-to & decision prompts ("Give me 5 tips...", "Should I buy...", "How do I boil an egg?")
  if (WRITING_OR_ADVICE_RE.test(q) && !EXPLICIT_LOOKUP_RE.test(q)) {
    return true;
  }

  // 5. HFE logic riddles, transitive ordering & code tracing prompts (never search Wikipedia!)
  if (/\b(taller\s+than|older\s+than|faster\s+than|sits\s+to\s+the\s+(?:left|right)|overtake\s+the\s+person|pound\s+of\s+feathers|bat\s+and\s+(?:a\s+)?ball|extract\s+only|reply\s+with\s+only|in\s+python,?\s+what\s+does)\b/i.test(q)) {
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
  // Preserve full UTF-8 Latin/accented characters (äöüßñáéíóú¿¡) & math symbols for LemAI 2.0 Multilingual!
  return String(text || "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[\x00-\x09\x0b-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function contentTokens(text) {
  return (String(text || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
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

// ---------------------------------------------------------------- 1b. Exact Deterministic Reasoning (HFE Reliability Floor)
// Handles exact character/string operations, decimal comparisons, calendar/clock math, sorting,
// and structured extraction where BPE subword tokenization normally blinds LLMs.
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const YEAR_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function trySolveExactReasoning(question) {
  const q = String(question || "").trim();
  const low = q.toLowerCase();

  // 1. Exact Character / Letter Counting: "How many 'r's in strawberry?" / "Count occurrences of 'n' in cinnamon"
  const countM =
    q.match(/how\s+many\s+(?:times\s+does\s+the\s+letter\s+)?['"`]?([a-z])['"`]?(?:'?s|\s+letters?)?\s+(?:appear\s+in|are\s+(?:there\s+)?in)\s+(?:the\s+word\s+)?['"`]?([a-z]+)['"`]?/i) ||
    q.match(/count\s+(?:the\s+)?(?:occurrences\s+of\s+)?(?:the\s+letter\s+)?['"`]?([a-z])['"`]?\s+in\s+(?:the\s+word\s+)?['"`]?([a-z]+)['"`]?/i) ||
    q.match(/in\s+(?:the\s+word\s+)?['"`]?([a-z]+)['"`]?,?\s+how\s+many\s+['"`]?([a-z])['"`]?(?:'?s|\s+letters?)?\s+are\s+there/i);
  if (countM) {
    const isFlipped = /^in\s+/i.test(countM[0]);
    const ch = (isFlipped ? countM[2] : countM[1]).toLowerCase();
    const word = isFlipped ? countM[1] : countM[2];
    if (word.length >= 2) {
      const chars = [...word];
      const cnt = chars.filter((c) => c.toLowerCase() === ch).length;
      const marked = chars.map((c) => (c.toLowerCase() === ch ? `[${c}]` : c)).join("-");
      const ans = `Spelling "${word}" letter by letter (${marked}), the letter '${ch}' appears **${cnt}** ${cnt === 1 ? "time" : "times"}.`;
      return { tool: "Exact Reasoner", badge: `'${ch}' in "${word}" = ${cnt}`, answer: ans, summary: ans };
    }
  }

  // 2. Exact Letter Position / Indexing: "What is the 4th letter of telescope?"
  const idxM =
    q.match(/(?:what\s+is\s+the|give\s+the)\s+(\d+)(?:st|nd|rd|th)\s+(?:letter|character)\s+(?:of|in)\s+(?:the\s+word\s+)?['"`]?([a-z]+)['"`]?/i) ||
    q.match(/which\s+(?:letter|character)\s+is\s+at\s+position\s+(\d+)\s+in\s+(?:the\s+word\s+)?['"`]?([a-z]+)['"`]?/i) ||
    q.match(/in\s+(?:the\s+word\s+)?['"`]?([a-z]+)['"`]?,?\s+what\s+(?:letter|character)\s+comes\s+(\d+)(?:st|nd|rd|th)/i);
  if (idxM) {
    const flipped = /^in\s+/i.test(idxM[0]);
    const pos = Number(flipped ? idxM[2] : idxM[1]);
    const word = flipped ? idxM[1] : idxM[2];
    if (pos >= 1 && pos <= word.length) {
      const ch = word[pos - 1];
      const numbered = [...word].map((c, i) => `${i + 1}=${c}`).join(", ");
      const ans = `Counting letters in "${word}" (${numbered}), position ${pos} is **'${ch}'**.`;
      return { tool: "Exact Reasoner", badge: `"${word}"[${pos}] = '${ch}'`, answer: ans, summary: ans };
    }
  }

  // 3. Exact String Reversal: "Spell avocado backwards" / "Reverse the string avocado"
  const revM =
    q.match(/(?:spell|write)\s+(?:the\s+(?:word|letters\s+of)\s+)?['"`]?([a-z0-9]+)['"`]?\s+(?:backwards|in\s+reverse(?:\s+order)?)/i) ||
    q.match(/(?:what\s+is\s+['"`]?([a-z0-9]+)['"`]?\s+reversed|reverse\s+(?:the\s+(?:word|string)\s+)?['"`]?([a-z0-9]+)['"`]?)/i);
  if (revM) {
    const word = (revM[1] || revM[2] || "").trim();
    if (word.length >= 2 && !/^(the|this|that|string|word)$/i.test(word)) {
      const rev = [...word].reverse().join("");
      const ans = `Reversing "${word}" letter by letter gives **${rev}**.`;
      return { tool: "Exact Reasoner", badge: `reverse("${word}") = ${rev}`, answer: ans, summary: ans };
    }
  }

  // 4. Exact Word Count: 'How many words are in this sentence: "..."'
  const wcM = q.match(/(?:how\s+many\s+words|word\s+count|count\s+(?:the\s+)?(?:exact\s+number\s+of\s+)?words)[^"']*["']([^"']{4,400})["']/i);
  if (wcM) {
    const words = wcM[1].trim().split(/\s+/).filter(Boolean);
    const ans = `There are **${words.length}** words in that sentence.`;
    return { tool: "Exact Reasoner", badge: `Word count = ${words.length}`, answer: ans, summary: ans };
  }

  // 5. Exact Decimal / Number Comparison: "Which number is larger: 14.9 or 14.17?" / "Is 9.11 greater than 9.9?"
  const cmpM = q.match(/\b(?:which(?:\s+number|\s+one)?\s+(?:is|has\s+the)\s+(?:larger|bigger|greater|higher|smaller|less)|between\s+(-?\d+(?:\.\d+)?)\s+and\s+(-?\d+(?:\.\d+)?)|compare\s+(-?\d+(?:\.\d+)?)\s+and\s+(-?\d+(?:\.\d+)?)|is\s+(-?\d+(?:\.\d+)?)\s+(?:larger|bigger|greater|smaller|less)\s+than\s+(-?\d+(?:\.\d+)?))\b/i);
  if (cmpM) {
    const nums = q.match(/-?\d+(?:\.\d+)?/g);
    if (nums && nums.length === 2) {
      const [aStr, bStr] = nums;
      const a = Number(aStr), b = Number(bStr);
      const askSmaller = /\b(smaller|less|lower)\b/i.test(low);
      if (/^is\s+/i.test(low)) {
        const res = askSmaller ? a < b : a > b;
        const ans = `${res ? "Yes" : "No"} — **${a > b ? aStr : bStr}** is larger than **${a > b ? bStr : aStr}**.`;
        return { tool: "Exact Reasoner", badge: `${aStr} vs ${bStr}`, answer: ans, summary: ans };
      }
      const winner = a === b ? "They are equal" : (askSmaller ? (a < b ? aStr : bStr) : (a > b ? aStr : bStr));
      const ans = a === b
        ? `**${aStr}** and **${bStr}** are equal.`
        : `**${winner}** is ${askSmaller ? "smaller" : "larger"} (${aStr} = ${a.toFixed(Math.max(2, (aStr.split(".")[1] || "").length))} vs ${bStr} = ${b.toFixed(Math.max(2, (bStr.split(".")[1] || "").length))}).`;
      return { tool: "Exact Reasoner", badge: `${winner} is ${askSmaller ? "smaller" : "larger"}`, answer: ans, summary: ans };
    }
  }

  // 6. Exact Day-of-Week Calendar Math: "If today is Tuesday, what day is 5 days from now?"
  const dayRe = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i;
  const dayM = q.match(dayRe);
  const deltaM = q.match(/\b(\d+)\s+days?\s+(?:from\s+now|later|after|ahead|forward|ago|before|back)\b|\bin\s+(\d+)\s+days?\b/i);
  if (dayM && deltaM) {
    const startIdx = WEEKDAYS.findIndex((d) => d.toLowerCase() === dayM[1].toLowerCase());
    const delta = Number(deltaM[1] || deltaM[2]);
    const isBack = /\b(ago|before|back)\b/i.test(deltaM[0]);
    const endIdx = ((startIdx + (isBack ? -delta : delta)) % 7 + 7) % 7;
    const endDay = WEEKDAYS[endIdx];
    const ans = `Counting ${delta} days ${isBack ? "back" : "forward"} from ${WEEKDAYS[startIdx]} lands on **${endDay}**.`;
    return { tool: "Exact Reasoner", badge: `${WEEKDAYS[startIdx]} ${isBack ? "-" : "+"} ${delta}d = ${endDay}`, answer: ans, summary: ans };
  }

  // 7. Exact Month Offset Math: "What month comes 2 months before April?"
  const monRe = new RegExp(`\\b(${YEAR_MONTHS.join("|")})\\b`, "i");
  const monM = q.match(monRe);
  const monDeltaM = q.match(/\b(\d+)\s+months?\s+(before|after|from)\b/i);
  if (monM && monDeltaM) {
    const startIdx = YEAR_MONTHS.findIndex((m) => m.toLowerCase() === monM[1].toLowerCase());
    const delta = Number(monDeltaM[1]);
    const isBack = monDeltaM[2].toLowerCase() === "before";
    const endMon = YEAR_MONTHS[((startIdx + (isBack ? -delta : delta)) % 12 + 12) % 12];
    const ans = `${delta} months ${isBack ? "before" : "after"} ${YEAR_MONTHS[startIdx]} is **${endMon}**.`;
    return { tool: "Exact Reasoner", badge: `${YEAR_MONTHS[startIdx]} ${isBack ? "-" : "+"} ${delta}m = ${endMon}`, answer: ans, summary: ans };
  }

  // 8. Exact Clock Arithmetic: "starts at 3:40 PM and lasts 45 minutes" / "Add 45 minutes to 3:40 PM"
  const timeM = q.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/i);
  const durM = q.match(/\b(?:lasts?|runs?\s+for|add|for|plus|after|a)\s+(\d{1,3})[-\s]*(?:min|minute|minutes)\b/i);
  if (timeM && durM) {
    let h = Number(timeM[1]), m = Number(timeM[2]);
    const ampm = (timeM[3] || "").toUpperCase();
    const dur = Number(durM[1]);
    if (ampm === "PM" && h < 12) h += 12;
    if (ampm === "AM" && h === 12) h = 0;
    const totalMin = (h * 60 + m + dur) % (24 * 60);
    const eh24 = Math.floor(totalMin / 60), em = totalMin % 60;
    let formatted;
    if (ampm) {
      const suf = eh24 >= 12 ? "PM" : "AM";
      const eh12 = eh24 % 12 || 12;
      formatted = `${eh12}:${String(em).padStart(2, "0")} ${suf}`;
    } else {
      formatted = `${String(eh24).padStart(2, "0")}:${String(em).padStart(2, "0")}`;
    }
    const ans = `Adding ${dur} minutes to ${timeM[0].trim()} gives **${formatted}**.`;
    return { tool: "Exact Reasoner", badge: `${timeM[0].trim()} + ${dur}m = ${formatted}`, answer: ans, summary: ans };
  }

  // 9. Exact Email Extraction: "Extract ONLY the email address from ..."
  if (/\b(extract|find|pull\s+out|what)\b.{0,28}\bemail\b/i.test(low)) {
    const em = q.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    if (em) {
      return { tool: "Exact Reasoner", badge: em[0], answer: em[0], summary: em[0] };
    }
  }

  // 10. Exact Number Sorting: "Sort these numbers from smallest to largest: 42, 7, 19, 3"
  if (/\bsort\b.{0,30}\bnumbers?\b/i.test(low)) {
    const nums = q.match(/-?\d+(?:\.\d+)?/g);
    if (nums && nums.length >= 3) {
      const desc = /\b(largest\s+to\s+smallest|descending|highest\s+to\s+lowest|biggest\s+to\s+smallest)\b/i.test(low);
      const sorted = nums.map(Number).sort((a, b) => (desc ? b - a : a - b));
      const ans = `Sorted in ${desc ? "descending" : "ascending"} order: **${sorted.join(", ")}**.`;
      return { tool: "Exact Reasoner", badge: sorted.join(", "), answer: ans, summary: ans };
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

function normalizeEntityToken(text) {
  return String(text || "")
    // Split glued alphanumeric product tokens: "5060TI" -> "5060 Ti", "iPhone16" -> "iPhone 16", "GTA6" -> "GTA 6", "PS5Pro" -> "PS5 Pro"
    .replace(/(\d{3,4})(ti|xt|xtx|pro|max|ultra|plus|super|mini|se|fe)\b/gi, (_, num, suf) => `${num} ${suf[0].toUpperCase()}${suf.slice(1).toLowerCase()}`)
    .replace(/\b(iphone|ipad|galaxy|pixel|ryzen|rtx|gtx|rx|gta|ps|xbox|windows|macos|switch)(\d+)/gi, "$1 $2")
    .replace(/\b(ps\s*5)(pro|slim)\b/gi, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

function extractCoreQuery(question) {
  let q = normalizeEntityToken(question.trim().replace(/^[¿¡\s]+|[?!.\s]+$/g, ""));
  q = q.replace(/\s+and\s+(?:where|when|what|how|why|who)\b.*$/i, "").trim();
  const stripped = q.replace(
    /^(?:(?:hey\s+lemmy|hi\s+lemmy|lemmy|lemai|so|well|wait|ok|okay)[,\s]+)*(?:can\s+you\s+(?:tell\s+me|list|name|search(?:\s+for)?|look\s+up|find)\s+|please\s+(?:list|name|tell\s+me)\s+|list\s+(?:all\s+)?(?:the\s+)?|name\s+(?:all\s+)?(?:the\s+)?|search\s+(?:the\s+web\s+for\s+|for\s+)?|do\s+you\s+know\s+|what\s+can\s+(?:i|you|we)\s+do\s+(?:in|at|near)\s+|what\s+things\s+(?:are\s+there\s+)?to\s+do\s+(?:in|at)\s+|what\s+(?:is|are)\s+the\s+best\s+(?:things|places|food|foods)\s+(?:in|to\s+try\s+in)\s+|what\s+is\s+the\s+|what's\s+the\s+|what\s+is\s+|what's\s+|what\s+are\s+(?:all\s+)?(?:the\s+)?|who\s+is\s+the\s+|who's\s+the\s+|who\s+is\s+|who\s+was\s+|where\s+is\s+the\s+|where\s+is\s+|where's\s+|where\s+does\s+|when\s+was\s+the\s+|when\s+was\s+|when\s+did\s+the\s+|when\s+did\s+|how\s+much\s+(?:does|is|was)\s+(?:the\s+)?|how\s+old\s+is\s+|tell\s+me\s+(?:all\s+)?(?:about\s+)?(?:the\s+)?|explain\s+(?:the\s+)?|wann\s+(?:wurde|erschien|kam)\s+(?:die\s+|der\s+|das\s+)?|was\s+(?:ist|sind)\s+(?:die\s+|der\s+|das\s+|ein\s+|eine\s+)?|wer\s+(?:ist|war)\s+(?:der\s+|die\s+)?|wo\s+(?:ist|liegt)\s+(?:die\s+|der\s+|das\s+)?|erkläre\s+(?:mir\s+)?(?:die\s+|der\s+|das\s+)?|erzähl\s+(?:mir\s+)?(?:etwas\s+)?(?:über\s+)?|cuándo\s+(?:salió|se\s+lanzó|nació|fue)\s+(?:la\s+|el\s+)?|cuando\s+(?:salio|se\s+lanzo|nacio|fue)\s+(?:la\s+|el\s+)?|qué\s+(?:es|son)\s+(?:la\s+|el\s+|los\s+|las\s+|un\s+|una\s+)?|que\s+(?:es|son)\s+(?:la\s+|el\s+|los\s+|las\s+)?|quién\s+(?:es|fue)\s+|quien\s+(?:es|fue)\s+|dónde\s+(?:está|queda)\s+(?:la\s+|el\s+)?|cuéntame\s+(?:sobre\s+)?|explica\s+(?:la\s+|el\s+)?)/i,
    ""
  ).trim();
  // Strip trailing question predicates in EN/DE/ES
  const cleaned = stripped
    .replace(/\s+(?:released|release\s+date|launched|launch\s+date|announced|come\s+out|came\s+out|born|died|founded|invented|created|made|cost|price|msrp|worth|start|started|end|ended|happen|happened|veröffentlicht|erschienen|erschien|geboren|gegründet|erfunden|kostet|herausgekommen|lanzado|lanzada|publicado|publicada|nacido|fundado|cuesta)$/i, "")
    .replace(/\b(?:release\s+date|launch\s+date|price|cost|msrp|hauptstadt\s+von|capital\s+de)\s+(?:of|for)?\s*(?:the\s+|la\s+|el\s+|der\s+|die\s+|das\s+)?/i, "")
    .trim();
  return cleaned.length >= 2 ? cleaned : (stripped.length >= 2 ? stripped : contentTokens(q).slice(0, 6).join(" "));
}

function buildSearchCandidates(coreQuery, fullQuestion) {
  const norm = normalizeEntityToken(coreQuery);
  const cands = [];
  // Strip generic hardware/media category words first so "NVIDIA 5060 Ti graphics card" -> "NVIDIA 5060 Ti"
  const noCat = norm
    .replace(/\b(graphics?\s*card|video\s*card|gpu|cpu|processor|phone|smartphone|console|game|movie|film|tv\s*show|series|song|album|book|car|vehicle)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (noCat.length >= 2) cands.push(noCat);
  if (norm.length >= 2 && !cands.includes(norm)) cands.push(norm);
  // Add NVIDIA GeForce RTX hint when user writes "NVIDIA 5060 Ti" / "4090" / "3080"
  if (/\bnvidia\b/i.test(noCat) && /\b[2345]0\d0\b/.test(noCat) && !/\brtx\b/i.test(noCat)) {
    const rtx = noCat.replace(/\bnvidia\s+/i, "GeForce RTX ");
    if (!cands.includes(rtx)) cands.unshift(rtx);
  }
  const toks = contentTokens(normalizeEntityToken(fullQuestion))
    .filter((t) => !/^(released|release|launched|launch|date|cost|price|msrp|born|died|founded|invented|created|graphics|card|video|specs|much|many)$/.test(t));
  if (toks.length >= 2) {
    const relaxed = toks.slice(0, 4).join(" ");
    if (!cands.includes(relaxed)) cands.push(relaxed);
  }
  return cands;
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

function parseHtmlTableGrid(tableHtml) {
  const rows = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const grid = [];
  for (let r = 0; r < rows.length; r++) {
    if (!grid[r]) grid[r] = [];
    const cells = rows[r].match(/<(?:th|td)[^>]*>[\s\S]*?<\/(?:th|td)>/gi) || [];
    let c = 0;
    for (const cellHtml of cells) {
      while (grid[r][c] !== undefined) c++;
      const rs = Math.min(12, Math.max(1, Number(cellHtml.match(/rowspan=["']?(\d+)/i)?.[1] || 1)));
      const cs = Math.min(12, Math.max(1, Number(cellHtml.match(/colspan=["']?(\d+)/i)?.[1] || 1)));
      const text = stripHtmlTags(cellHtml);
      for (let dr = 0; dr < rs; dr++) {
        if (!grid[r + dr]) grid[r + dr] = [];
        for (let dc = 0; dc < cs; dc++) {
          grid[r + dr][c + dc] = text;
        }
      }
      c += cs;
    }
  }
  return grid;
}

function detectFactIntent(question) {
  const low = question.toLowerCase();
  if (/\b(when\b|release\s*date|released|launch(?:ed)?|come\s*out|came\s*out|announce[d]?)\b/i.test(low)) {
    return { key: "release", labelRe: /\b(release|launch\s*date|initial\s*release|announced|introduced|available)\b/i, askLabel: "Release date" };
  }
  if (/\b(price|cost|msrp|how\s+much)\b/i.test(low)) {
    return { key: "price", labelRe: /\b(msrp|price|launch\s*price|cost|usd)\b/i, askLabel: "Launch price" };
  }
  if (/\b(born|birthday|birth\s*date)\b/i.test(low)) {
    return { key: "born", labelRe: /\bborn\b/i, askLabel: "Born" };
  }
  if (/\b(founded|established|created)\b/i.test(low)) {
    return { key: "founded", labelRe: /\b(founded|established|formed)\b/i, askLabel: "Founded" };
  }
  if (/\b(vram|memory|ram|specs?|specifications?|cores?|architecture|bus)\b/i.test(low)) {
    return { key: "specs", labelRe: /\b(release|msrp|price|memory|vram|cores?|architecture|process|tdp|watt)\b/i, askLabel: "Specs" };
  }
  return null;
}

function extractEntityPattern(question) {
  const norm = normalizeEntityToken(question);
  // Look for specific model numbers like "5060 Ti", "4090", "9800X3D", "iPhone 16 Pro", "PS5 Pro", "RX 9070 XT"
  const m =
    norm.match(/\b(\d{3,4}\s*(?:ti|xt|xtx|super|pro|max|ultra|plus|fe|x3d)?)\b/i) ||
    norm.match(/\b(iphone\s*\d+(?:\s*(?:pro\s*max|pro|plus|mini|e))?|galaxy\s*s\d+(?:\s*(?:ultra|plus))?|pixel\s*\d+(?:\s*pro)?|ps\s*5(?:\s*pro)?|switch\s*2)\b/i);
  return m ? m[1].replace(/\s+/g, " ").trim() : "";
}

function extractStructuredFactFromWikiHtml(html, pageTitle, fullQuestion) {
  const intent = detectFactIntent(fullQuestion);
  const entityPat = extractEntityPattern(fullQuestion);
  const entityRe = entityPat
    ? new RegExp(`(?:^|\\b)${entityPat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(?:\\b|$)`, "i")
    : null;

  // 1. Check wikitables (supports both Column-oriented comparison tables like RTX 50 series AND Row-oriented tables!)
  if (entityRe) {
    const tables = html.match(/<table[^>]*wikitable[^>]*>[\s\S]*?<\/table>/gi) || [];
    for (const tbl of tables) {
      if (!entityRe.test(tbl)) continue;
      const grid = parseHtmlTableGrid(tbl);
      if (grid.length < 2) continue;

      // 1a. Column-oriented: entity appears in top 2 header rows -> read down that column!
      let matchCol = -1;
      let colHeaderName = "";
      for (let hr = 0; hr < Math.min(2, grid.length); hr++) {
        for (let c = 1; c < (grid[hr]?.length || 0); c++) {
          const cell = grid[hr][c] || "";
          if (entityRe.test(cell)) {
            // Prefer exact match (e.g. "5060 Ti" over "5060" or "5070 Ti")
            matchCol = c;
            const prefix = (grid[hr][0] || "").trim();
            colHeaderName = prefix && !cell.toLowerCase().includes(prefix.toLowerCase()) && prefix.length <= 24
              ? `${prefix} ${cell}`
              : cell;
            break;
          }
        }
        if (matchCol >= 0) break;
      }

      if (matchCol >= 0) {
        const facts = [];
        let primaryMatch = null;
        for (let r = 1; r < grid.length; r++) {
          const label = [grid[r][0], grid[r][1]]
            .filter((v, idx, arr) => v && (idx === 0 || (v !== arr[0] && matchCol > 1 && idx < matchCol)))
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
          const val = (grid[r][matchCol] || "").trim();
          if (!label || !val || val === label || val.length > 140) continue;
          if (/release|launch|msrp|price|memory|vram|cores?|architecture|tdp|clock|bus/i.test(label)) {
            facts.push({ label, val });
            if (intent && !primaryMatch && intent.labelRe.test(label)) {
              primaryMatch = { label, val };
            }
          }
        }
        if (facts.length) {
          const summaryParts = facts.slice(0, 6).map((f) => `${f.label}: ${f.val}`);
          let directAnswer = null;
          if (primaryMatch && (intent.key === "release" || intent.key === "price")) {
            const extra = facts.find((f) => f.label !== primaryMatch.label && /release|msrp|price/i.test(f.label));
            const extraNote = extra ? ` (${extra.label}: ${extra.val})` : "";
            directAnswer = `The **${colHeaderName}** (${pageTitle}) has a **${primaryMatch.label}** of **${primaryMatch.val}**${extraNote}.`;
          }
          return {
            factLine: `${colHeaderName} (${pageTitle}) — ${summaryParts.join(" | ")}.`,
            directAnswer,
          };
        }
      }

      // 1b. Row-oriented: entity appears in first 2 columns -> map across header row!
      const headers = grid[0] || [];
      for (let r = 1; r < grid.length; r++) {
        const rowName = `${grid[r][0] || ""} ${grid[r][1] || ""}`.trim();
        if (!entityRe.test(rowName)) continue;
        const facts = [];
        let primaryMatch = null;
        for (let c = 1; c < Math.min(headers.length, grid[r].length); c++) {
          const label = (headers[c] || "").trim();
          const val = (grid[r][c] || "").trim();
          if (!label || !val || val === rowName || val.length > 120) continue;
          if (/release|launch|date|msrp|price|memory|vram|cores?|bus|tdp|arch/i.test(label)) {
            facts.push({ label, val });
            if (intent && !primaryMatch && intent.labelRe.test(label)) {
              primaryMatch = { label, val };
            }
          }
        }
        if (facts.length) {
          const summaryParts = facts.slice(0, 6).map((f) => `${f.label}: ${f.val}`);
          const directAnswer = primaryMatch && (intent.key === "release" || intent.key === "price")
            ? `The **${grid[r][0] || entityPat}** has a **${primaryMatch.label}** of **${primaryMatch.val}**.`
            : null;
          return {
            factLine: `${grid[r][0] || entityPat} — ${summaryParts.join(" | ")}.`,
            directAnswer,
          };
        }
      }
    }
  }

  // 2. Check Wikipedia Infobox (<table class="infobox">) for single-subject pages (e.g. PS5, iPhone 16, movies, people)
  // Guard: if the user asked for a specific model number (e.g. "5060 Ti") that isn't in the page title or infobox,
  // don't return a generic parent brand's infobox date (e.g. "Nvidia RTX" 2018)!
  const infobox = html.match(/<table[^>]*infobox[^>]*>[\s\S]*?<\/table>/i)?.[0];
  if (infobox && intent && (!entityRe || entityRe.test(pageTitle) || entityRe.test(infobox))) {
    const grid = parseHtmlTableGrid(infobox);
    const facts = [];
    let primaryMatch = null;
    for (const row of grid) {
      if (row.length < 2) continue;
      const label = (row[0] || "").trim();
      const val = (row[1] || "").trim();
      if (!label || !val || label === val || val.length > 160) continue;
      if (intent.labelRe.test(label)) {
        if (!primaryMatch) primaryMatch = { label, val };
        facts.push({ label, val });
      } else if (/release|launch|price|msrp|born|founded|developer|manufacturer|cpu|gpu|memory/i.test(label)) {
        facts.push({ label, val });
      }
    }
    if (primaryMatch) {
      const summaryParts = facts.slice(0, 5).map((f) => `${f.label}: ${f.val}`);
      const directAnswer = (intent.key === "release" || intent.key === "price" || intent.key === "born" || intent.key === "founded")
        ? `According to ${pageTitle}, **${primaryMatch.label}**: **${primaryMatch.val}**.`
        : null;
      return {
        factLine: `${pageTitle} — ${summaryParts.join(" | ")}.`,
        directAnswer,
      };
    }
  }
  return null;
}

async function fetchDeepWebResults(query, fullQuestion, maxChars, signal, lang = "en") {
  const candidates = buildSearchCandidates(query, fullQuestion);
  const wikiLangs = lang === "en" ? ["en"] : [lang, "en"];
  let activeLang = lang;
  let hits = [];
  for (const wl of wikiLangs) {
    for (const cand of candidates) {
      const sUrl = `https://${wl}.wikipedia.org/w/api.php?` + new URLSearchParams({
        action: "query", list: "search", srsearch: cand, srlimit: "4", format: "json", origin: "*",
      });
      const sRes = await fetch(sUrl, { signal });
      if (!sRes.ok) continue;
      const sData = await sRes.json();
      if (sData?.query?.search?.length) {
        hits = sData.query.search;
        activeLang = wl;
        break;
      }
    }
    if (hits.length) break;
  }
  if (!hits.length) return null;

  // Rank search hits BEFORE fetching extracts so we fetch the best article directly (fewer API calls, avoids "List of ..." beating main articles!)
  const normQ = normalizeEntityToken(fullQuestion);
  const qToks = contentTokens(normQ).filter((t) => !/^(graphics|card|video|released|release|launched|cost|price|when|what|grafikkarte|veröffentlicht|erschien|tarjeta|gráfica|salió|lanzó)$/.test(t));
  const seriesNum = normQ.match(/\b([2-9]\d)\d{2}\b/)?.[1] || ""; // e.g. "5060" -> series "50"
  const isListQ = LIST_QUERY_RE.test(fullQuestion);
  const rankedHits = hits.map((h, idx) => {
    const tl = h.title.toLowerCase();
    let score = -idx * 0.8;
    if (!isListQ && /^(?:list of|liste der|anexo:)\b/.test(tl)) score -= 4;
    if (tl === query.toLowerCase()) score += 6;
    if (seriesNum && new RegExp(`\\b${seriesNum}[-\\s]*(?:series|serie)\\b`, "i").test(tl)) score += 4.5;
    score += qToks.filter((t) => tl.includes(t)).length * 1.5;
    return { hit: h, score };
  }).sort((a, b) => b.score - a.score).map((x) => x.hit);

  const primaryTitle = rankedHits[0].title;
  const eUrl = `https://${activeLang}.wikipedia.org/w/api.php?` + new URLSearchParams({
    action: "query", prop: "extracts", explaintext: "1", exchars: "12000", redirects: "1",
    titles: primaryTitle, format: "json", origin: "*",
  });
  const eRes = await fetch(eUrl, { signal });
  if (!eRes.ok) return null;
  const eData = await eRes.json();
  const primary = Object.values(eData?.query?.pages || {}).find((p) => p?.extract && p.extract.length >= 40);
  if (!primary) return null;

  let combined = selectBestParagraphs(primary.extract, normQ, maxChars);
  let directAnswer = null;

  // If the question asks for a specific release date, price, spec, birth date, or specific model number,
  // parse Wikipedia's HTML tables & infoboxes (which TextExtracts strips!).
  const needsTableCheck = Boolean(detectFactIntent(fullQuestion) || extractEntityPattern(fullQuestion));
  if (needsTableCheck) {
    try {
      const pUrl = `https://${activeLang}.wikipedia.org/w/api.php?` + new URLSearchParams({
        action: "parse", page: primary.title, prop: "text", redirects: "1", format: "json", origin: "*",
      });
      const pRes = await fetch(pUrl, { signal });
      if (pRes.ok) {
        const pData = await pRes.json();
        const html = pData?.parse?.text?.["*"];
        if (html) {
          const structured = extractStructuredFactFromWikiHtml(html, primary.title, fullQuestion);
          if (structured) {
            combined = `${structured.factLine} ${combined}`.slice(0, maxChars);
            if (structured.directAnswer) directAnswer = structured.directAnswer;
          }
        }
      }
    } catch { /* fallback cleanly to extract */ }
  }

  const sources = [];
  for (const h of rankedHits.slice(0, 3)) {
    sources.push({
      title: h.title,
      url: `https://${activeLang}.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, "_"))}`,
      snippet: stripHtmlTags(h.snippet || "").slice(0, 140),
    });
  }

  if (combined.length < 30) return null;
  const langTag = activeLang === "de" ? " DE" : (activeLang === "es" ? " ES" : "");
  return {
    source: `Web Search${langTag} (${sources.length} sources)`,
    topic: primary.title,
    summary: combined.slice(0, maxChars),
    directAnswer,
    sources,
  };
}

const VAGUE_PRONOUN_TOPIC_RE = /^(?:(?:about|on|for|regarding|explaining|über|zum\s+thema|sobre)\s+)?(?:(?:how|what|why|wie|was|warum|c[oó]mo|qu[eé])\s+)?(?:it|this|that|they|them|these|those|the\s+(?:pdf|doc|document|file|topic|subject|app|system|thing|stuff|article|text|guide|rubric)|this\s+(?:pdf|doc|document|file|topic|thing|guide|rubric)|something|anything|everything|stuff|things?|es|das|dieses?|diese|diesem|der\s+text|das\s+pdf|dieses\s+pdf|dar[uü]ber|dazu|esto|eso|este\s+pdf|el\s+documento)(?:\s+(?:works?|is|are|does|did|means?|funktioniert|funktionieren|ist|sind|funciona|funcionan|es))?$/i;

export function isVaguePronounTopic(topic) {
  const cleaned = String(topic || "")
    .replace(/\b(?:with|of|around|about|roughly)?\s*\d+\s*slides?\b/gi, "")
    .replace(/\b(?:google\s+slides?|slide\s*deck|presentation|powerpoint|google\s+doc(?:ument)?|spreadsheet|csv|präsentation)\b/gi, "")
    .replace(/\b(?:in|into|on|to)\s+(?:my\s+)?(?:google\s+drive|drive)\b/gi, "")
    .replace(/[?.!,;:"'“”`]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 2) return true;
  return VAGUE_PRONOUN_TOPIC_RE.test(cleaned);
}

const ACRONYM_WIKI_MAP = [
  [/^ai$/i, "Artificial intelligence"],
  [/^ki$/i, "Künstliche Intelligenz"],
  [/^llms?$/i, "Large language model"],
  [/^ml$/i, "Machine learning"],
  [/^nlp$/i, "Natural language processing"],
  [/^cpu$/i, "Central processing unit"],
  [/^gpu$/i, "Graphics processing unit"],
];

function normalizeTopicForWiki(topic) {
  if (isVaguePronounTopic(topic)) return "";
  let s = normalizeEntityToken(String(topic || "").trim())
    .replace(/\b(?:with|of|around|about|roughly)?\s*\d+\s*slides?\b/gi, "")
    .replace(/\b(?:google\s+slides?|slide\s*deck|presentation|powerpoint|google\s+doc(?:ument)?|spreadsheet|csv|präsentation)\b/gi, "")
    .replace(/\b(?:for\s+(?:a|an|my)?\s*(?:school|class|work|college|university|exam|study)?\s*(?:project|assignment|report|talk|deck)?)\b/gi, "")
    .replace(/\b(?:in|into|on|to)\s+(?:my\s+)?(?:google\s+drive|drive)\b/gi, "")
    .replace(/\s+/g, " ")
    .replace(/[?.!,;:]+$/g, "")
    .trim();

  // Unwrap "how <X> works" / "wie <X> funktioniert" / "cómo funciona <X>" -> "<X>"
  const howM =
    s.match(/^how\s+(?:a\s+|an\s+|the\s+)?(.+?)\s+(?:works?|worked|functions?|operates?)$/i) ||
    s.match(/^wie\s+(?:ein\s+|eine\s+|der\s+|die\s+|das\s+)?(.+?)\s+(?:funktioniert|funktionieren)$/i) ||
    s.match(/^c[oó]mo\s+funcionan?\s+(?:el\s+|la\s+|los\s+|las\s+)?(.+)$/i);
  if (howM) {
    s = howM[1].trim();
  }

  if (isVaguePronounTopic(s)) return "";
  for (const [re, expanded] of ACRONYM_WIKI_MAP) {
    if (re.test(s)) return expanded;
  }
  return s;
}

function cleanWikiSentenceText(raw) {
  let s = String(raw || "")
    .replace(/\[[^\]]{1,24}\]/g, " ")
    .replace(/\(\s*(?:listen|pronunciation|\/[^)]{1,45}\/)[^)]*\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

function splitCleanWikiSentences(text) {
  const safe = cleanWikiSentenceText(text)
    .replace(/\b(U\.S|U\.K|E\.U|Dr|Mr|Mrs|Ms|Prof|St|No|vs|ca|approx|e\.g|i\.e|Jan|Feb|Mar|Apr|Aug|Sept|Oct|Nov|Dec)\./g, "$1\u0001")
    .replace(/(\d)\.(\d)/g, "$1\u0002$2");
  return safe
    .split(/(?<=[.!?])\s+(?=[A-ZÄÖÜÑ"“(0-9])/)
    .map((s) => s.replace(/\u0001/g, ".").replace(/\u0002/g, ".").trim())
    .filter((s) => s.length >= 24 && /[a-zA-ZäöüßÄÖÜáéíóúñÁÉÍÓÚÑ]{3}/.test(s));
}

const WIKI_SKIP_SECTION_RE = /^(?:see also|references|external links|further reading|notes|bibliography|sources|gallery|citations|works cited|explanatory notes|siehe auch|einzelnachweise|weblinks|literatur|anmerkungen|véase también|referencias|enlaces externos|bibliografía|notas)$/i;

function parseWikiStructuredSections(extract) {
  const raw = String(extract || "").trim();
  if (!raw) return { leadSentences: [], sections: [] };
  const lines = raw.split(/\r?\n/);
  let currentHeading = "";
  let currentLevel = 0;
  let currentLines = [];
  const rawBlocks = [];

  for (const line of lines) {
    const hM = line.match(/^(=+)\s*([^=].*?)\s*=+\s*$/);
    if (hM) {
      rawBlocks.push({ heading: currentHeading, level: currentLevel, text: currentLines.join("\n").trim() });
      currentLevel = hM[1].length;
      currentHeading = hM[2].trim();
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }
  rawBlocks.push({ heading: currentHeading, level: currentLevel, text: currentLines.join("\n").trim() });

  const leadSentences = [];
  const sections = [];
  let activeParent = null;
  let currentH2Title = "";

  for (const blk of rawBlocks) {
    if (!blk.heading) {
      if (!blk.text) continue;
      const paras = blk.text.split(/\n{2,}/).filter(Boolean);
      for (const p of paras) {
        leadSentences.push(...splitCleanWikiSentences(p));
      }
      continue;
    }
    if (WIKI_SKIP_SECTION_RE.test(blk.heading)) {
      if (blk.level <= 2) {
        activeParent = null;
        currentH2Title = "";
      }
      continue;
    }
    if (blk.level <= 2) {
      currentH2Title = blk.heading;
      activeParent = null;
    }
    if (!blk.text) continue;

    const sents = [];
    for (const p of blk.text.split(/\n{2,}/).filter(Boolean)) {
      sents.push(...splitCleanWikiSentences(p));
    }
    if (!sents.length) continue;

    if (blk.level <= 2) {
      activeParent = { heading: blk.heading, group: blk.heading, sentences: sents };
      sections.push(activeParent);
    } else if (activeParent && activeParent.sentences.length < 3) {
      const prefix = `${blk.heading}: `;
      for (const s of sents.slice(0, 3)) {
        activeParent.sentences.push(s.length + prefix.length <= 185 ? prefix + s : s);
      }
    } else {
      const subHeading = currentH2Title && currentH2Title.length + blk.heading.length <= 48 && blk.heading.toLowerCase() !== currentH2Title.toLowerCase()
        ? `${currentH2Title}: ${blk.heading}`
        : blk.heading;
      sections.push({ heading: subHeading, group: currentH2Title || blk.heading, sentences: sents });
    }
  }
  return { leadSentences, sections };
}

export async function fetchTopicResearchForQuiz(topic, hintText = "") {
  if (isVaguePronounTopic(topic)) return null;
  const clean = normalizeTopicForWiki(topic);
  if (clean.length < 2) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8500);
  try {
    const preferredLang = detectQueryLanguage(hintText || topic);
    const langs = preferredLang !== "en" ? [preferredLang, "en"] : ["en"];
    const candidates = buildSearchCandidates(clean, clean);
    let hits = [];
    let matchedLang = "en";

    for (const lang of langs) {
      for (const cand of candidates) {
        const sUrl = `https://${lang}.wikipedia.org/w/api.php?` + new URLSearchParams({
          action: "query", list: "search", srsearch: cand, srlimit: "3", format: "json", origin: "*",
        });
        const sRes = await fetch(sUrl, { signal: ctrl.signal });
        if (!sRes.ok) continue;
        const sData = await sRes.json();
        if (sData?.query?.search?.length) {
          hits = sData.query.search;
          matchedLang = lang;
          break;
        }
      }
      if (hits.length) break;
    }
    if (!hits.length) return null;

    const title = hits[0].title;
    // Omit exchars because MediaWiki TextExtracts caps exchars at 1200; full explaintext gives all sections
    const eUrl = `https://${matchedLang}.wikipedia.org/w/api.php?` + new URLSearchParams({
      action: "query", prop: "extracts", explaintext: "1", exsectionformat: "wiki", redirects: "1",
      titles: title, format: "json", origin: "*",
    });
    const eRes = await fetch(eUrl, { signal: ctrl.signal });
    if (!eRes.ok) return null;
    const eData = await eRes.json();
    const page = Object.values(eData?.query?.pages || {}).find((p) => p?.extract);
    if (!page?.extract) return null;

    const parsed = parseWikiStructuredSections(page.extract);
    return {
      title,
      lang: matchedLang,
      url: `https://${matchedLang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
      text: page.extract.slice(0, 28000),
      leadSentences: parsed.leadSentences,
      sections: parsed.sections,
      sources: hits.slice(0, 3).map((h) => ({
        title: h.title,
        url: `https://${matchedLang}.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, "_"))}`,
        snippet: stripHtmlTags(h.snippet || "").slice(0, 140),
      })),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchTopicResearchForSlides(topic, hintText = "") {
  return fetchTopicResearchForQuiz(topic, hintText);
}

export async function lookupOnlineFacts(question, lastTopic = "", maxChars = 640) {
  if (shouldSkipSearch(question)) return null;

  // 1. Check Wiktionary for explicit definition queries
  const def = await tryFetchDefinition(question);
  if (def) return def;

  // 2. Resolve follow-up questions against lastTopic
  const normQuestion = normalizeEntityToken(question);
  const qToks = contentTokens(normQuestion);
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
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    // 3. Structured List / Table Web Extraction (e.g. "the 50 states", "all planets", "7 wonders")
    if (LIST_QUERY_RE.test(question)) {
      const listRes = await tryFetchStructuredWebList(question, searchQuery, ctrl.signal);
      if (listRes) {
        wikiCache.set(key, listRes);
        return listRes;
      }
    }

    // 4. Parallel Multi-Source Web Search (auto-selects en/de/es Wikipedia based on query language!)
    const queryLang = detectQueryLanguage(question);
    const [ddgRes, deepRes] = await Promise.all([
      fetchDuckDuckGo(searchQuery, ctrl.signal),
      fetchDeepWebResults(searchQuery, question, maxChars, ctrl.signal, queryLang),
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

    // Relevance guard (skips rejecting when we already extracted a verified directAnswer from table/infobox!)
    if (res && !res.directAnswer && !isFollowup && qToks.length > 0) {
      const titleLow = res.topic.toLowerCase();
      const sumLow = res.summary.toLowerCase();
      const titleHit = qToks.some((t) => titleLow.includes(t) || (t.length > 4 && titleLow.includes(t.slice(0, -1))));
      const sumHits = qToks.filter((t) => sumLow.includes(t)).length;
      if (!titleHit && sumHits < Math.min(2, qToks.length)) {
        res = null;
      }
    }
    if (res && !res.directAnswer && !/\b(song|album|band|singer|music|single|track)\b/i.test(question)) {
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
