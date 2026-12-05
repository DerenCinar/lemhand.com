// LemAI Quiz Tool Engine — generates interactive multiple-choice & study quizzes
// from ANY open topic (via live Web Search) OR from uploaded study guides, PDFs, notes & math docs.

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function uniqueChoices(correct, candidates) {
  const seen = new Set([String(correct).trim().toLowerCase()]);
  const out = [String(correct).trim()];
  for (const c of candidates) {
    const s = String(c).trim();
    const k = s.toLowerCase();
    if (!s || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length === 4) break;
  }
  let bump = 1;
  while (out.length < 4) {
    const num = Number(correct);
    const fb = Number.isFinite(num) ? String(num + bump * 2) : `Option ${out.length + 1}`;
    if (!seen.has(fb.toLowerCase())) {
      seen.add(fb.toLowerCase());
      out.push(fb);
    }
    bump++;
  }
  const mixed = shuffle(out);
  return {
    choices: mixed,
    answerIndex: mixed.findIndex((x) => x.toLowerCase() === String(correct).trim().toLowerCase()),
  };
}

export function detectQuizRequest(rawText, hasAttachments = false) {
  const q = String(rawText || "").trim();
  if (!q) return null;
  const low = q.toLowerCase();

  // Do not hijack Canvas ("build a quiz website/app")
  if (/\b(website|webpage|web\s*app|html|css|canvas|game)\b/i.test(low)) return null;

  const isQuiz =
    /^\/quiz\b/i.test(low) ||
    /\b(?:create|make|generate|build|give\s+me|start)\s+(?:a\s+)?(?:\d+\s*[-\s]?question\s+)?(?:easy\s+|medium\s+|hard\s+)?(?:practice\s+|study\s+|multiple[-\s]?choice\s+)?(?:quiz|test|flashcards?|exam)\b/i.test(low) ||
    /\bquiz\s+me\b/i.test(low) ||
    /\btest\s+my\s+knowledge\b/i.test(low) ||
    (hasAttachments && /\b(quiz|practice\s+questions?|test\s+me|study\s+questions?)\b/i.test(low));

  if (!isQuiz) return null;

  const countM = low.match(/\b(\d{1,2})\s*(?:[-\s]?questions?|items?|problems?)\b/);
  const count = countM ? Math.min(12, Math.max(3, Number(countM[1]))) : 6;

  let difficulty = "Medium";
  if (/\b(easy|beginner|basic|simple|intro)\b/i.test(low)) difficulty = "Easy";
  else if (/\b(hard|difficult|advanced|challenging|ap|honors)\b/i.test(low)) difficulty = "Hard";

  let topic = q
    .replace(/^\/quiz\s*/i, "")
    .replace(/^(?:please\s+|can\s+you\s+)?(?:create|make|generate|build|give\s+me|start|quiz\s+me|test\s+my\s+knowledge)\s*/i, "")
    .replace(/^(?:a\s+)?(?:\d+\s*[-\s]?question\s+)?(?:easy\s+|medium\s+|hard\s+)?(?:practice\s+|study\s+|multiple[-\s]?choice\s+)?(?:quiz|test|exam|questions?)\s*/i, "")
    .replace(/^(?:on|about|for|from|over|covering|based\s+on)\s+/i, "")
    .replace(/^(?:my\s+|the\s+|this\s+)?(?:provided\s+|attached\s+|uploaded\s+)?/i, "")
    .replace(/[?!.\s]+$/, "")
    .trim();

  const refersToFile = hasAttachments && (
    !topic ||
    /\b(study\s*guide|notes|file|pdf|document|doc|sheet|guide|attachment|it|this)\b/i.test(low)
  );

  return {
    topic: topic || (hasAttachments ? "Uploaded Study Guide" : "General Knowledge"),
    count,
    difficulty,
    refersToFile,
  };
}

// ------------------------------------------------------------------ Math Problem Generators (for Math Study Guides & Math Topics)
const MATH_GENERATORS = [
  {
    id: "linear_solve",
    re: /\b(linear|equation|solve\s+for\s+x|algebra|variable|one[-\s]?step|two[-\s]?step)\b/i,
    make(diff) {
      const a = diff === "Easy" ? randInt(2, 5) : (diff === "Hard" ? randInt(-9, -2) : randInt(2, 9));
      const x = diff === "Easy" ? randInt(2, 8) : randInt(-7, 11);
      const b = randInt(-12, 15);
      const c = a * x + b;
      const sign = b >= 0 ? `+ ${b}` : `- ${Math.abs(b)}`;
      const { choices, answerIndex } = uniqueChoices(String(x), [String(-x), String(x + 2), String(x - 1), String(Math.round((c + b) / a))]);
      return {
        tag: "Algebra",
        question: `Solve for x: ${a}x ${sign} = ${c}`,
        choices,
        answerIndex,
        explanation: `Subtract ${b} from both sides to get ${a}x = ${c - b}, then divide by ${a} to get x = ${x}.`,
      };
    },
  },
  {
    id: "slope_intercept",
    re: /\b(slope|intercept|y\s*=\s*mx|linear\s+function|graph|line)\b/i,
    make(diff) {
      const m = diff === "Easy" ? randInt(1, 5) : randInt(-6, 7) || 3;
      const b = randInt(-8, 10);
      const x1 = randInt(1, 5);
      const y1 = m * x1 + b;
      const x2 = x1 + randInt(2, 4);
      const y2 = m * x2 + b;
      const askSlope = Math.random() < 0.55;
      if (askSlope) {
        const { choices, answerIndex } = uniqueChoices(String(m), [String(-m), String(m + 1), String(b), String(m === 0 ? 2 : m * 2)]);
        return {
          tag: "Linear Functions",
          question: `What is the slope of the line passing through (${x1}, ${y1}) and (${x2}, ${y2})?`,
          choices,
          answerIndex,
          explanation: `Use m = (y2 - y1) / (x2 - x1) = (${y2} - ${y1}) / (${x2} - ${x1}) = ${y2 - y1} / ${x2 - x1} = ${m}.`,
        };
      }
      const bSign = b >= 0 ? `+ ${b}` : `- ${Math.abs(b)}`;
      const ans = `(${x1}, ${y1})`;
      const { choices, answerIndex } = uniqueChoices(ans, [`(${x1}, ${y1 + m})`, `(${x1}, ${m * x1 - b})`, `(${y1}, ${x1})`]);
      return {
        tag: "Linear Functions",
        question: `Which point lies on the line y = ${m}x ${bSign}?`,
        choices,
        answerIndex,
        explanation: `Plug x = ${x1} into y = ${m}(${x1}) ${bSign} = ${y1}, giving the point (${x1}, ${y1}).`,
      };
    },
  },
  {
    id: "line_intersect",
    re: /\b(intersect|system|simultaneous|two\s+lines)\b/i,
    make() {
      const x = randInt(-4, 6);
      const m1 = randInt(1, 4);
      let m2 = randInt(-3, 5);
      if (m2 === m1) m2 = m1 + 2;
      const b1 = randInt(-6, 8);
      const y = m1 * x + b1;
      const b2 = y - m2 * x;
      const f = (m, b) => `y = ${m}x ${b >= 0 ? `+ ${b}` : `- ${Math.abs(b)}`}`;
      const ans = `(${x}, ${y})`;
      const { choices, answerIndex } = uniqueChoices(ans, [`(${x + 1}, ${y})`, `(${-x}, ${y})`, `(${y}, ${x})`, `(${x}, ${y - 2})`]);
      return {
        tag: "Systems of Equations",
        question: `Where do the lines ${f(m1, b1)} and ${f(m2, b2)} intersect?`,
        choices,
        answerIndex,
        explanation: `Set ${m1}x + ${b1} = ${m2}x + ${b2} → ${m1 - m2}x = ${b2 - b1} → x = ${x}. Substituting back gives y = ${y}, so the intersection is (${x}, ${y}).`,
      };
    },
  },
  {
    id: "quadratic",
    re: /\b(quadratic|factor|parabola|discriminant|roots?|x\^2|x²)\b/i,
    make(diff) {
      const r1 = diff === "Easy" ? randInt(1, 5) : randInt(-6, 6);
      let r2 = diff === "Easy" ? randInt(2, 6) : randInt(-5, 7);
      if (r2 === r1) r2 = r1 + 2;
      const b = -(r1 + r2);
      const c = r1 * r2;
      const bStr = b === 0 ? "" : (b > 0 ? ` + ${b}x` : ` - ${Math.abs(b)}x`);
      const cStr = c === 0 ? "" : (c > 0 ? ` + ${c}` : ` - ${Math.abs(c)}`);
      const sorted = [r1, r2].sort((a, b2) => a - b2);
      const ans = `x = ${sorted[0]} and x = ${sorted[1]}`;
      const { choices, answerIndex } = uniqueChoices(ans, [
        `x = ${-sorted[1]} and x = ${-sorted[0]}`,
        `x = ${sorted[0] + 1} and x = ${sorted[1] - 1}`,
        `x = ${sorted[0]} and x = ${sorted[1] + 2}`,
      ]);
      return {
        tag: "Quadratics",
        question: `What are the solutions to x²${bStr}${cStr} = 0?`,
        choices,
        answerIndex,
        explanation: `Factor into (x ${r1 >= 0 ? `- ${r1}` : `+ ${Math.abs(r1)}`})(x ${r2 >= 0 ? `- ${r2}` : `+ ${Math.abs(r2)}`}) = 0, giving ${ans}.`,
      };
    },
  },
  {
    id: "pythagorean",
    re: /\b(pythagor|triangle|hypotenuse|geometry|area|perimeter|circle|volume)\b/i,
    make(diff) {
      const triples = diff === "Hard"
        ? [[5, 12, 13], [8, 15, 17], [7, 24, 25], [9, 12, 15]]
        : [[3, 4, 5], [6, 8, 10], [5, 12, 13], [9, 12, 15]];
      const [a, b, c] = pick(triples);
      const { choices, answerIndex } = uniqueChoices(String(c), [String(a + b), String(c + 2), String(c - 1), String(Math.round(Math.sqrt(a * a + b * b + 15)))]);
      return {
        tag: "Geometry",
        question: `A right triangle has legs of length ${a} and ${b}. What is the length of its hypotenuse?`,
        choices,
        answerIndex,
        explanation: `By the Pythagorean theorem, c = √(${a}² + ${b}²) = √(${a * a} + ${b * b}) = √${c * c} = ${c}.`,
      };
    },
  },
  {
    id: "circle_geometry",
    re: /\b(circle|radius|diameter|circumference|pi|geometry|area)\b/i,
    make() {
      const r = randInt(3, 10);
      const areaCoeff = r * r;
      const ans = `${areaCoeff}π`;
      const { choices, answerIndex } = uniqueChoices(ans, [`${2 * r}π`, `${areaCoeff * 2}π`, `${r + 2}π`]);
      return {
        tag: "Geometry",
        question: `What is the exact area of a circle with radius r = ${r}?`,
        choices,
        answerIndex,
        explanation: `The area of a circle is A = πr². Substituting r = ${r} gives A = π(${r}²) = ${areaCoeff}π.`,
      };
    },
  },
  {
    id: "derivative",
    re: /\b(calculus|derivative|differenti|power\s+rule|integral|limit|rate\s+of\s+change)\b/i,
    make(diff) {
      const a = diff === "Easy" ? randInt(2, 5) : randInt(2, 9);
      const n = diff === "Easy" ? randInt(2, 4) : randInt(3, 7);
      const k = randInt(2, 9);
      const ans = `${a * n}x^${n - 1} + ${k}`;
      const { choices, answerIndex } = uniqueChoices(ans, [
        `${a * n}x^${n} + ${k}`,
        `${a}x^${n - 1} + ${k}`,
        `${a * (n - 1)}x^${n - 1}`,
      ]);
      return {
        tag: "Calculus",
        question: `Using the power rule, what is the derivative f'(x) of f(x) = ${a}x^${n} + ${k}x - 4?`,
        choices,
        answerIndex,
        explanation: `Apply d/dx(x^n) = n·x^(n-1): ${a}·${n}x^${n - 1} + ${k} - 0 = ${ans}.`,
      };
    },
  },
  {
    id: "percent_ratio",
    re: /\b(percent|percentage|ratio|proportion|fraction|discount|interest|arithmetic|math)\b/i,
    make(diff) {
      const pct = pick(diff === "Easy" ? [10, 20, 25, 50] : [15, 25, 30, 35, 40, 60]);
      const base = pick([60, 80, 120, 160, 200, 240, 300]);
      const ansVal = (pct / 100) * base;
      const { choices, answerIndex } = uniqueChoices(String(ansVal), [
        String(ansVal + 10),
        String(Math.max(5, ansVal - 12)),
        String(base - ansVal),
      ]);
      return {
        tag: "Percentages",
        question: `What is ${pct}% of ${base}?`,
        choices,
        answerIndex,
        explanation: `Convert ${pct}% to ${pct / 100} and multiply by ${base}: ${pct / 100} × ${base} = ${ansVal}.`,
      };
    },
  },
  {
    id: "exponents",
    re: /\b(exponent|power|logarithm|log|radical|square\s+root|algebra|math)\b/i,
    make(diff) {
      const base = pick([2, 3, 4, 5]);
      const e1 = randInt(2, 4);
      const e2 = randInt(1, 3);
      const ans = `${base}^${e1 + e2}`;
      const { choices, answerIndex } = uniqueChoices(ans, [
        `${base}^${e1 * e2}`,
        `${base * base}^${e1 + e2}`,
        `${base}^${Math.abs(e1 - e2) || 1}`,
      ]);
      return {
        tag: "Exponents",
        question: `Simplify using exponent rules: (${base}^${e1}) × (${base}^${e2})`,
        choices,
        answerIndex,
        explanation: `When multiplying powers with the same base, add the exponents: ${base}^(${e1} + ${e2}) = ${ans}.`,
      };
    },
  },
  {
    id: "statistics",
    re: /\b(mean|median|mode|average|statistics|data|probability)\b/i,
    make() {
      const nums = [randInt(4, 10), randInt(11, 16), randInt(17, 22), randInt(23, 28), randInt(29, 35)];
      const median = nums[2];
      const mean = (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(1).replace(/\.0$/, "");
      const scrambled = shuffle(nums);
      const { choices, answerIndex } = uniqueChoices(String(median), [String(nums[1]), String(nums[3]), String(mean), String(median + 2)]);
      return {
        tag: "Statistics",
        question: `What is the median of the dataset: ${scrambled.join(", ")}?`,
        choices,
        answerIndex,
        explanation: `Sort the values in order (${nums.join(", ")}). The middle (3rd) value is ${median}.`,
      };
    },
  },
];

function looksLikeMathText(text) {
  return /\b(math|algebra|geometry|calculus|trigonometry|quadratic|slope|pythagor|equation|derivative|integral|exponent|fraction|percent|polynomial|inequality|statistics|mean|median|y\s*=\s*mx)\b/i.test(text);
}

function generateMathQuestions(contextText, count, difficulty) {
  const matched = MATH_GENERATORS.filter((g) => g.re.test(contextText));
  const pool = matched.length >= 2 ? matched : MATH_GENERATORS;
  const qs = [];
  const usedPrompts = new Set();
  for (let i = 0; i < count * 3 && qs.length < count; i++) {
    const gen = pool[i % pool.length];
    const item = gen.make(difficulty);
    if (!usedPrompts.has(item.question)) {
      usedPrompts.add(item.question);
      qs.push(item);
    }
  }
  return qs;
}

// ------------------------------------------------------------------ Document & Live Web Text Question Extractor
function cleanSentence(s) {
  return String(s || "")
    .replace(/\[[^\]]+\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTermDefinitions(text) {
  const pairs = [];
  const seen = new Set();
  const lines = String(text || "").split(/\r?\n/);

  // Pattern 1: "Term: Definition" or "- Term — Definition"
  for (const rawLine of lines) {
    const line = rawLine.replace(/^[-*•\d.)\s]+/, "").trim();
    const m = line.match(/^([A-Za-z][A-Za-z0-9\s/()'-]{2,42})\s*(?::|—|–| - )\s*([^.\n]{18,200})/);
    if (m) {
      const term = m[1].trim();
      const def = cleanSentence(m[2]);
      if (!/^(note|example|chapter|unit|section|page|summary|review|question|answer|step)$/i.test(term) && !seen.has(term.toLowerCase())) {
        seen.add(term.toLowerCase());
        pairs.push({ term, def });
      }
    }
  }

  // Pattern 2: "X is/are/refers to/means Y." inside prose sentences
  const sentences = cleanSentence(text).split(/(?<=[.!?])\s+/);
  for (const s of sentences) {
    if (s.length < 35 || s.length > 220) continue;
    const m = s.match(/^(?:The\s+|A\s+|An\s+)?([A-Z][A-Za-z0-9\s'-]{2,36})\s+(is|are|was|were|refers to|means|represents|measures|describes)\s+(.{18,160})[.!?]?$/);
    if (m) {
      const term = m[1].trim();
      const def = cleanSentence(m[3]).replace(/[.!?]+$/, "");
      if (term.split(" ").length <= 4 && !/^(This|That|These|Those|It|There|Here|They|He|She|However|Although|Because|Some|Many|Most|Both|Each|All|Such|Other|Several)\b/i.test(term) && !seen.has(term.toLowerCase())) {
        seen.add(term.toLowerCase());
        pairs.push({ term, def, fullSentence: s });
      }
    }
  }
  return pairs;
}

function extractYearFacts(text) {
  const facts = [];
  const sentences = cleanSentence(text).split(/(?<=[.!?])\s+/);
  for (const s of sentences) {
    if (s.length < 35 || s.length > 210) continue;
    const m = s.match(/\b(1[4-9]\d{2}|20[0-2]\d)\b/);
    if (m && /\b(in|on|born|founded|released|launched|signed|started|ended|began|established|discovered|invented|published|built|created|war|battle|treaty)\b/i.test(s)) {
      facts.push({ year: Number(m[1]), sentence: s });
    }
  }
  return facts;
}

function extractClozeFacts(text) {
  const cloze = [];
  const sentences = cleanSentence(text).split(/(?<=[.!?])\s+/);
  for (const s of sentences) {
    if (s.length < 45 || s.length > 195) continue;
    // Find a strong capitalized or technical keyword inside the sentence (not the very first word)
    const words = s.split(/\s+/);
    let target = null;
    for (let i = 2; i < words.length - 1; i++) {
      const w = words[i].replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
      if (w.length >= 6 && /^[A-Za-z][a-zA-Z-]+$/.test(w) && !/^(however|because|through|between|against|without|another|several|million|billion|century|general|usually|including|different|important|following|example)$/i.test(w)) {
        target = w;
        if (/^[A-Z]/.test(w)) break;
      }
    }
    if (target) {
      const blanked = s.replace(new RegExp(`\\b${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`), "________");
      if (blanked !== s) cloze.push({ target, blanked, sentence: s });
    }
  }
  return cloze;
}

function buildTextGroundedQuestions(sourceText, topicLabel, count, difficulty) {
  const qs = [];
  const usedQ = new Set();
  const defs = extractTermDefinitions(sourceText);
  const years = extractYearFacts(sourceText);
  const clozes = extractClozeFacts(sourceText);

  const allTerms = defs.map((d) => d.term).concat(clozes.map((c) => c.target));
  const allDefs = defs.map((d) => d.def);

  // 1. Term-Definition questions (highest quality for study guides & encyclopedic topics!)
  for (const d of shuffle(defs)) {
    if (qs.length >= Math.ceil(count * 0.55)) break;
    const askTerm = defs.length >= 4 && Math.random() < 0.5;
    if (askTerm) {
      const distractors = shuffle(allTerms.filter((t) => t.toLowerCase() !== d.term.toLowerCase()));
      if (distractors.length < 3) continue;
      const { choices, answerIndex } = uniqueChoices(d.term, distractors);
      const qText = `Which term best matches this description: "${d.def}"?`;
      if (!usedQ.has(qText)) {
        usedQ.add(qText);
        qs.push({
          tag: "Concept Check",
          question: qText,
          choices,
          answerIndex,
          explanation: `${d.term}: ${d.def}.`,
        });
      }
    } else if (allDefs.length >= 3) {
      const trimClean = (str) => (str.length <= 120 ? str : str.slice(0, 120).replace(/\s+\S*$/, "") + "...");
      const distractors = shuffle(allDefs.filter((x) => x.toLowerCase() !== d.def.toLowerCase())).map(trimClean);
      const ans = trimClean(d.def);
      const { choices, answerIndex } = uniqueChoices(ans, distractors);
      const qText = `According to ${topicLabel}, what is ${d.term}?`;
      if (!usedQ.has(qText)) {
        usedQ.add(qText);
        qs.push({
          tag: "Definition",
          question: qText,
          choices,
          answerIndex,
          explanation: `${d.term} — ${d.def}.`,
        });
      }
    }
  }

  // 2. Year / Timeline questions
  for (const y of shuffle(years)) {
    if (qs.length >= count) break;
    const masked = y.sentence.replace(String(y.year), "____");
    const spread = difficulty === "Hard" ? [1, 2, 3, -1, -2, -3] : [4, 7, 10, -5, -8, 12];
    const distractors = shuffle(spread).map((d) => String(Math.min(2026, Math.max(1200, y.year + d))));
    const { choices, answerIndex } = uniqueChoices(String(y.year), distractors);
    const qText = `Fill in the correct year: "${masked}"`;
    if (!usedQ.has(qText)) {
      usedQ.add(qText);
      qs.push({
        tag: "Timeline",
        question: qText,
        choices,
        answerIndex,
        explanation: y.sentence,
      });
    }
  }

  // 3. Cloze / Key-Term Recall questions
  const wordPool = Array.from(new Set(
    (sourceText.match(/\b[A-Za-z][a-zA-Z-]{5,20}\b/g) || []).filter((w) => !/^(however|because|through|between|against|without|another|several|including|different|important|following)$/i.test(w))
  ));
  for (const cl of shuffle(clozes)) {
    if (qs.length >= count) break;
    const sameCase = wordPool.filter((w) => w.toLowerCase() !== cl.target.toLowerCase() && (/^[A-Z]/.test(cl.target) ? /^[A-Z]/.test(w) : /^[a-z]/.test(w)));
    const distractors = shuffle(sameCase.length >= 3 ? sameCase : wordPool.filter((w) => w.toLowerCase() !== cl.target.toLowerCase()));
    if (distractors.length < 3) continue;
    const { choices, answerIndex } = uniqueChoices(cl.target, distractors);
    const qText = `Complete the statement: "${cl.blanked}"`;
    if (!usedQ.has(qText)) {
      usedQ.add(qText);
      qs.push({
        tag: "Key Fact",
        question: qText,
        choices,
        answerIndex,
        explanation: cl.sentence,
      });
    }
  }

  return qs.slice(0, count);
}

export async function generateInteractiveQuiz({ topic, count = 6, difficulty = "Medium", attachments = [], fetchTopicResearch }) {
  const safeCount = Math.min(12, Math.max(3, Number(count) || 6));
  const combinedAttText = (attachments || []).map((a) => String(a.content || "").trim()).filter(Boolean).join("\n\n").trim();

  // Case A: Built from uploaded study guide / PDF / notes / code!
  if (combinedAttText.length >= 25) {
    const fileLabel = attachments.length === 1 ? attachments[0].name : `${attachments.length} uploaded files`;
    const isMathGuide = looksLikeMathText(combinedAttText + " " + topic);
    let questions = [];

    // Mix document-extracted concept questions + mathematically verified problems if it's a math study guide!
    const textQs = buildTextGroundedQuestions(combinedAttText, fileLabel, isMathGuide ? Math.max(2, Math.floor(safeCount / 2)) : safeCount, difficulty);
    questions.push(...textQs);

    if (isMathGuide && questions.length < safeCount) {
      const mathQs = generateMathQuestions(combinedAttText + " " + topic, safeCount - questions.length, difficulty);
      questions.push(...mathQs);
    }

    // If short study guide still needs more questions, enrich with live web search on its topic
    if (questions.length < safeCount && fetchTopicResearch && topic && !/uploaded\s+study\s+guide/i.test(topic)) {
      const research = await fetchTopicResearch(topic);
      if (research?.text) {
        const extra = buildTextGroundedQuestions(research.text, research.title, safeCount - questions.length, difficulty);
        questions.push(...extra);
      }
    }

    return {
      title: topic && !/study\s*guide/i.test(topic) ? `${topic} Quiz` : `${attachments[0].name.replace(/\.[^.]+$/, "")} Quiz`,
      subtitle: `Generated from ${fileLabel} • ${difficulty}`,
      sourceLabel: `Study Guide: ${fileLabel}`,
      difficulty,
      sources: [],
      questions: questions.slice(0, safeCount),
    };
  }

  // Case B: Open Math Topic (no file uploaded)
  if (looksLikeMathText(topic)) {
    const mathQs = generateMathQuestions(topic, safeCount, difficulty);
    return {
      title: `${topic} Practice Quiz`,
      subtitle: `Auto-generated verified math problems • ${difficulty}`,
      sourceLabel: "LemAI Math Quiz Engine",
      difficulty,
      sources: [],
      questions: mathQs.slice(0, safeCount),
    };
  }

  // Case C: Any Open Topic via Live Web Research!
  const research = fetchTopicResearch ? await fetchTopicResearch(topic) : null;
  if (research?.text) {
    const webQs = buildTextGroundedQuestions(research.text, research.title, safeCount, difficulty);
    if (webQs.length >= 2) {
      return {
        title: `${research.title} Quiz`,
        subtitle: `Grounded in live web facts • ${difficulty}`,
        sourceLabel: `Web Research: ${research.title}`,
        difficulty,
        sources: research.sources || [],
        questions: webQs.slice(0, safeCount),
      };
    }
  }

  // Fallback general practice quiz if offline/obscure topic
  const fallbackQs = generateMathQuestions("math algebra geometry", safeCount, difficulty);
  return {
    title: `${topic || "Practice"} Quiz`,
    subtitle: `Interactive practice quiz • ${difficulty}`,
    sourceLabel: "LemAI Quiz Engine",
    difficulty,
    sources: [],
    questions: fallbackQs.slice(0, safeCount),
  };
}
