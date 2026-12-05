// LemAI Quiz Tool Engine v2 — strictly topic-grounded interactive quizzes
// Supports ANY open topic (via live Web Research) AND uploaded study guides/PDFs (English & German).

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
    /\b(?:create|make|generate|build|give\s+me|start|erstelle|mach)\s+(?:a\s+|ein\s+)?(?:\d+\s*[-\s]?(?:question|fragen)\s+)?(?:easy\s+|medium\s+|hard\s+)?(?:practice\s+|study\s+|multiple[-\s]?choice\s+|übungs)?(?:quiz|test|flashcards?|exam|prüfung)\b/i.test(low) ||
    /\bquiz\s+me\b/i.test(low) ||
    /\btest\s+my\s+knowledge\b/i.test(low) ||
    (hasAttachments && /\b(quiz|practice\s+questions?|test\s+me|study\s+questions?|übungsaufgaben|fragen)\b/i.test(low));

  if (!isQuiz) return null;

  const countM = low.match(/\b(\d{1,2})\s*(?:[-\s]?(?:questions?|items?|problems?|fragen|aufgaben))\b/);
  const count = countM ? Math.min(12, Math.max(3, Number(countM[1]))) : 6;

  let difficulty = "Medium";
  if (/\b(easy|beginner|basic|simple|intro|leicht|einfach)\b/i.test(low)) difficulty = "Easy";
  else if (/\b(hard|difficult|advanced|challenging|ap|honors|schwer|schwierig)\b/i.test(low)) difficulty = "Hard";

  let topic = q
    .replace(/^\/quiz\s*/i, "")
    .replace(/^(?:please\s+|can\s+you\s+|bitte\s+)?(?:create|make|generate|build|give\s+me|start|quiz\s+me|test\s+my\s+knowledge|erstelle|mach\s+mir)\s*/i, "")
    .replace(/^(?:a\s+|ein\s+)?(?:\d+\s*[-\s]?(?:question|fragen)\s+)?(?:easy\s+|medium\s+|hard\s+)?(?:practice\s+|study\s+|multiple[-\s]?choice\s+)?(?:quiz|test|exam|questions?)\s*/i, "")
    .replace(/^(?:on|about|for|from|over|covering|based\s+on|über|zu|zum\s+thema)\s+/i, "")
    .replace(/^(?:my\s+|the\s+|this\s+|meine[mnrs]?\s+)?(?:provided\s+|attached\s+|uploaded\s+)?/i, "")
    .replace(/[?!.\s]+$/, "")
    .trim();

  const refersToFile = hasAttachments && (
    !topic ||
    /\b(study\s*guide|notes|file|pdf|document|doc|sheet|guide|attachment|kompetenzcheck|mathearbeit|it|this)\b/i.test(low)
  );

  return {
    topic: topic || (hasAttachments ? "Uploaded Study Guide" : "General Knowledge"),
    count,
    difficulty,
    refersToFile,
  };
}

// ------------------------------------------------------------------ Topic-Strict Math Generators (English + German!)
// Each topic has MULTIPLE distinct problem variants so even a single specific topic gets 6 diverse, strictly on-topic questions!
const MATH_TOPICS = [
  {
    id: "quadratic",
    label: "Quadratic Equations",
    re: /\b(quadratic|quadratisch\w*|parabola|parabel\w*|scheitelpunkt\w*|pq[-\s]?formel|nullstelle\w*|discriminant|diskriminante|factoring|x\^2|x²|binomi\w*)\b/i,
    variants: [
      // Variant 1: Factoring / roots
      (diff) => {
        const r1 = diff === "Easy" ? randInt(1, 5) : randInt(-6, 6);
        let r2 = diff === "Easy" ? randInt(2, 6) : randInt(-5, 7);
        if (r2 === r1) r2 = r1 + 2;
        const b = -(r1 + r2), c = r1 * r2;
        const bStr = b === 0 ? "" : (b > 0 ? ` + ${b}x` : ` - ${Math.abs(b)}x`);
        const cStr = c === 0 ? "" : (c > 0 ? ` + ${c}` : ` - ${Math.abs(c)}`);
        const sorted = [r1, r2].sort((a, b2) => a - b2);
        const ans = `x = ${sorted[0]} and x = ${sorted[1]}`;
        const { choices, answerIndex } = uniqueChoices(ans, [
          `x = ${-sorted[1]} and x = ${-sorted[0]}`,
          `x = ${sorted[0] + 1} and x = ${sorted[1] - 1}`,
          `x = ${sorted[0]} and x = ${sorted[1] + 2}`,
          `x = ${sorted[0] - 2} and x = ${sorted[1] + 1}`,
          `x = ${sorted[0] + 2} and x = ${sorted[1] + 2}`,
        ]);
        return {
          tag: "Quadratics (Roots)",
          question: `Find the roots (solutions) of x²${bStr}${cStr} = 0:`,
          choices, answerIndex,
          explanation: `Factor into (x ${r1 >= 0 ? `- ${r1}` : `+ ${Math.abs(r1)}`})(x ${r2 >= 0 ? `- ${r2}` : `+ ${Math.abs(r2)}`}) = 0, giving ${ans}.`,
        };
      },
      // Variant 2: Vertex / Scheitelpunktform
      (diff) => {
        const a = diff === "Easy" ? pick([1, 2]) : pick([-2, -1, 2, 3]);
        const d = randInt(-6, 6) || 2;
        const e = randInt(-7, 7) || 3;
        const inner = d >= 0 ? `(x - ${d})²` : `(x + ${Math.abs(d)})²`;
        const eStr = e >= 0 ? `+ ${e}` : `- ${Math.abs(e)}`;
        const aStr = a === 1 ? "" : (a === -1 ? "-" : String(a));
        const ans = `(${d}, ${e})`;
        const { choices, answerIndex } = uniqueChoices(ans, [
          `(${-d}, ${e})`,
          `(${d}, ${-e})`,
          `(${e}, ${d})`,
          `(${-d}, ${-e})`,
          `(${d + 1}, ${e - 1})`,
        ]);
        return {
          tag: "Quadratics (Vertex)",
          question: `What is the vertex (Scheitelpunkt) of the parabola f(x) = ${aStr}${inner} ${eStr}?`,
          choices, answerIndex,
          explanation: `In vertex form f(x) = a(x - d)² + e, the vertex is S(d, e) = (${d}, ${e}).`,
        };
      },
      // Variant 3: Discriminant
      () => {
        const a = pick([1, 2]);
        const b = randInt(2, 8);
        const c = randInt(-4, 6);
        const disc = b * b - 4 * a * c;
        const ans = String(disc);
        const { choices, answerIndex } = uniqueChoices(ans, [String(b * b + 4 * a * c), String(disc + 4), String(b * b - 2 * a * c)]);
        const cStr = c >= 0 ? `+ ${c}` : `- ${Math.abs(c)}`;
        return {
          tag: "Quadratics (Discriminant)",
          question: `Compute the discriminant (b² - 4ac) of ${a === 1 ? "" : a}x² + ${b}x ${cStr} = 0:`,
          choices, answerIndex,
          explanation: `Substitute a = ${a}, b = ${b}, c = ${c}: D = ${b}² - 4(${a})(${c}) = ${b * b} - ${4 * a * c} = ${disc}.`,
        };
      },
      // Variant 4: Evaluate f(x)
      () => {
        const a = pick([1, 2, 3]);
        const b = randInt(-4, 5);
        const c = randInt(-5, 6);
        const x = randInt(-3, 4) || 2;
        const y = a * x * x + b * x + c;
        const bStr = b >= 0 ? `+ ${b}x` : `- ${Math.abs(b)}x`;
        const cStr = c >= 0 ? `+ ${c}` : `- ${Math.abs(c)}`;
        const { choices, answerIndex } = uniqueChoices(String(y), [String(y + a), String(y - 2), String(a * x + b * x + c)]);
        return {
          tag: "Quadratic Functions",
          question: `Evaluate f(${x}) for f(x) = ${a === 1 ? "" : a}x² ${bStr} ${cStr}:`,
          choices, answerIndex,
          explanation: `Substitute x = ${x}: ${a}(${x}²) + (${b})(${x}) + (${c}) = ${a * x * x} + ${b * x} + ${c} = ${y}.`,
        };
      },
    ],
  },
  {
    id: "pythagorean",
    label: "Pythagorean Theorem",
    re: /\b(pythagor\w*|hypotenuse|kathete\w*|rechtwinklig\w*|right\s+triangle)\b/i,
    variants: [
      // Variant 1: Find hypotenuse c
      (diff) => {
        const triples = diff === "Hard" ? [[5, 12, 13], [8, 15, 17], [7, 24, 25], [9, 12, 15]] : [[3, 4, 5], [6, 8, 10], [5, 12, 13], [9, 12, 15]];
        const [a, b, c] = pick(triples);
        const { choices, answerIndex } = uniqueChoices(String(c), [String(a + b), String(c + 2), String(c - 1)]);
        return {
          tag: "Pythagorean Theorem",
          question: `A right triangle has legs a = ${a} and b = ${b}. What is the hypotenuse c?`,
          choices, answerIndex,
          explanation: `c = √(a² + b²) = √(${a * a} + ${b * b}) = √${c * c} = ${c}.`,
        };
      },
      // Variant 2: Find missing leg b
      () => {
        const [a, b, c] = pick([[3, 4, 5], [6, 8, 10], [5, 12, 13], [8, 15, 17], [9, 12, 15]]);
        const { choices, answerIndex } = uniqueChoices(String(b), [String(c - a), String(b + 2), String(b - 1), String(a + c)]);
        return {
          tag: "Pythagorean Theorem",
          question: `A right triangle has hypotenuse c = ${c} and one leg a = ${a}. What is the other leg b?`,
          choices, answerIndex,
          explanation: `b = √(c² - a²) = √(${c * c} - ${a * a}) = √${b * b} = ${b}.`,
        };
      },
      // Variant 3: Identify a valid right triangle
      () => {
        const good = pick(["3, 4, 5", "5, 12, 13", "6, 8, 10", "8, 15, 17"]);
        const { choices, answerIndex } = uniqueChoices(good, ["4, 5, 7", "5, 6, 9", "3, 5, 7"]);
        return {
          tag: "Pythagorean Theorem",
          question: `Which set of side lengths forms a right triangle (satisfies a² + b² = c²)?`,
          choices, answerIndex,
          explanation: `Only ${good} satisfies a² + b² = c².`,
        };
      },
    ],
  },
  {
    id: "trigonometry",
    label: "Trigonometry",
    re: /\b(trig\w*|sinus|cosinus|tangens|\bsin\b|\bcos\b|\btan\b|sohcahtoa)\b/i,
    variants: [
      () => {
        const [opp, adj, hyp] = pick([[3, 4, 5], [5, 12, 13], [8, 15, 17]]);
        const fn = pick(["sin", "cos", "tan"]);
        const ans = fn === "sin" ? `${opp}/${hyp}` : (fn === "cos" ? `${adj}/${hyp}` : `${opp}/${adj}`);
        const { choices, answerIndex } = uniqueChoices(ans, [`${adj}/${hyp}`, `${opp}/${adj}`, `${hyp}/${opp}`, `${adj}/${opp}`]);
        return {
          tag: "Trigonometry",
          question: `In a right triangle with opposite = ${opp}, adjacent = ${adj}, and hypotenuse = ${hyp}, what is ${fn}(θ)?`,
          choices, answerIndex,
          explanation: `SOH-CAH-TOA: sin = opp/hyp, cos = adj/hyp, tan = opp/adj → ${fn}(θ) = ${ans}.`,
        };
      },
      () => {
        const item = pick([
          { q: "sin(30°)", a: "0.5", d: ["1", "0.866", "0"] },
          { q: "cos(60°)", a: "0.5", d: ["0.866", "1", "0"] },
          { q: "tan(45°)", a: "1", d: ["0.5", "0", "2"] },
          { q: "sin(90°)", a: "1", d: ["0", "0.5", "-1"] },
          { q: "cos(0°)", a: "1", d: ["0", "0.5", "-1"] },
        ]);
        const { choices, answerIndex } = uniqueChoices(item.a, item.d);
        return {
          tag: "Trigonometry",
          question: `What is the exact value of ${item.q}?`,
          choices, answerIndex,
          explanation: `From the unit circle / special right triangles, ${item.q} = ${item.a}.`,
        };
      },
    ],
  },
  {
    id: "linear",
    label: "Linear Equations & Functions",
    re: /\b(linear\w*|slope|steigung\w*|intercept|gerade\w*|y\s*=\s*mx|lineare\s+gleichung\w*|intersect\w*|schnittpunkt\w*|system\s+of\s+equations|gleichungssystem\w*|\blgs\b)\b/i,
    variants: [
      (diff) => {
        const a = diff === "Easy" ? randInt(2, 5) : randInt(2, 9);
        const x = diff === "Easy" ? randInt(2, 8) : randInt(-7, 10);
        const b = randInt(-12, 15);
        const c = a * x + b;
        const sign = b >= 0 ? `+ ${b}` : `- ${Math.abs(b)}`;
        const { choices, answerIndex } = uniqueChoices(String(x), [String(-x), String(x + 2), String(x - 1)]);
        return {
          tag: "Linear Equations",
          question: `Solve for x: ${a}x ${sign} = ${c}`,
          choices, answerIndex,
          explanation: `Subtract ${b} from both sides to get ${a}x = ${c - b}, then divide by ${a} → x = ${x}.`,
        };
      },
      (diff) => {
        const m = diff === "Easy" ? randInt(1, 5) : (randInt(-6, 6) || 3);
        const b = randInt(-8, 10);
        const x1 = randInt(1, 5), y1 = m * x1 + b;
        const x2 = x1 + randInt(2, 4), y2 = m * x2 + b;
        const { choices, answerIndex } = uniqueChoices(String(m), [String(-m), String(m + 1), String(b)]);
        return {
          tag: "Slope & Lines",
          question: `What is the slope (m) of the line passing through (${x1}, ${y1}) and (${x2}, ${y2})?`,
          choices, answerIndex,
          explanation: `m = (y2 - y1) / (x2 - x1) = (${y2} - ${y1}) / (${x2} - ${x1}) = ${m}.`,
        };
      },
      () => {
        const x = randInt(-4, 6);
        const m1 = randInt(1, 4);
        let m2 = randInt(-3, 5);
        if (m2 === m1) m2 = m1 + 2;
        const b1 = randInt(-6, 8);
        const y = m1 * x + b1;
        const b2 = y - m2 * x;
        const f = (m, b) => `y = ${m}x ${b >= 0 ? `+ ${b}` : `- ${Math.abs(b)}`}`;
        const ans = `(${x}, ${y})`;
        const { choices, answerIndex } = uniqueChoices(ans, [`(${x + 1}, ${y})`, `(${-x}, ${y})`, `(${y}, ${x})`]);
        return {
          tag: "Line Intersection",
          question: `Where do the two lines ${f(m1, b1)} and ${f(m2, b2)} intersect?`,
          choices, answerIndex,
          explanation: `Set ${m1}x + ${b1} = ${m2}x + ${b2} → x = ${x}, y = ${y}, giving (${x}, ${y}).`,
        };
      },
    ],
  },
  {
    id: "powers_roots",
    label: "Powers & Square Roots",
    re: /\b(exponent\w*|power\w*|potenz\w*|wurzel\w*|square\s*root|radical\w*|logarithm\w*)\b/i,
    variants: [
      () => {
        const base = pick([2, 3, 4, 5]);
        const e1 = randInt(2, 5), e2 = randInt(1, 4);
        const ans = `${base}^${e1 + e2}`;
        const { choices, answerIndex } = uniqueChoices(ans, [`${base}^${e1 * e2}`, `${base * base}^${e1 + e2}`, `${base}^${Math.abs(e1 - e2) || 1}`]);
        return {
          tag: "Exponents",
          question: `Simplify using exponent laws: (${base}^${e1}) × (${base}^${e2})`,
          choices, answerIndex,
          explanation: `Add exponents with the same base: ${base}^(${e1} + ${e2}) = ${ans}.`,
        };
      },
      () => {
        const base = pick([2, 3, 5]);
        const e1 = randInt(2, 4), e2 = randInt(2, 3);
        const ans = `${base}^${e1 * e2}`;
        const { choices, answerIndex } = uniqueChoices(ans, [`${base}^${e1 + e2}`, `${base * e2}^${e1}`, `${base}^${e1 * e2 + 1}`]);
        return {
          tag: "Exponents",
          question: `Simplify: (${base}^${e1})^${e2}`,
          choices, answerIndex,
          explanation: `Multiply exponents when raising a power to a power: ${base}^(${e1} × ${e2}) = ${ans}.`,
        };
      },
      () => {
        const a = pick([4, 9, 16, 25, 36, 49, 64, 81, 100, 121, 144]);
        const r = Math.sqrt(a);
        const { choices, answerIndex } = uniqueChoices(String(r), [String(r + 2), String(r - 1), String(a / 2)]);
        return {
          tag: "Square Roots",
          question: `Evaluate the square root: √${a}`,
          choices, answerIndex,
          explanation: `Since ${r} × ${r} = ${a}, √${a} = ${r}.`,
        };
      },
    ],
  },
  {
    id: "geometry",
    label: "Geometry (Area & Volume)",
    re: /\b(geometry|geometrie|circle|kreis\w*|area|fläche\w*|umfang|circumference|volume|volumen|zylinder|cylinder|prisma|prism|strahlensatz)\b/i,
    variants: [
      () => {
        const r = randInt(3, 10);
        const ans = `${r * r}π`;
        const { choices, answerIndex } = uniqueChoices(ans, [`${2 * r}π`, `${r * r * 2}π`, `${r + 2}π`]);
        return {
          tag: "Circle Area",
          question: `What is the exact area of a circle with radius r = ${r}?`,
          choices, answerIndex,
          explanation: `A = πr² = π(${r}²) = ${r * r}π.`,
        };
      },
      () => {
        const r = randInt(3, 11);
        const ans = `${2 * r}π`;
        const { choices, answerIndex } = uniqueChoices(ans, [`${r * r}π`, `${r}π`, `${4 * r}π`]);
        return {
          tag: "Circle Circumference",
          question: `What is the exact circumference of a circle with radius r = ${r}?`,
          choices, answerIndex,
          explanation: `C = 2πr = 2π(${r}) = ${2 * r}π.`,
        };
      },
      () => {
        const b = randInt(4, 14) * 2;
        const h = randInt(3, 11);
        const area = (b * h) / 2;
        const { choices, answerIndex } = uniqueChoices(String(area), [String(b * h), String(area + h), String(b + h)]);
        return {
          tag: "Triangle Area",
          question: `What is the area of a triangle with base b = ${b} and height h = ${h}?`,
          choices, answerIndex,
          explanation: `A = ½ × base × height = ½ × ${b} × ${h} = ${area}.`,
        };
      },
      () => {
        const r = randInt(2, 6), h = randInt(3, 9);
        const ans = `${r * r * h}π`;
        const { choices, answerIndex } = uniqueChoices(ans, [`${2 * r * h}π`, `${r * h}π`, `${r * r * h * 2}π`]);
        return {
          tag: "Cylinder Volume",
          question: `What is the exact volume of a cylinder with radius r = ${r} and height h = ${h}?`,
          choices, answerIndex,
          explanation: `V = πr²h = π(${r}²)(${h}) = ${r * r * h}π.`,
        };
      },
    ],
  },
  {
    id: "percent",
    label: "Percentages & Ratios",
    re: /\b(percent\w*|prozent\w*|rabatt|discount|zins\w*|interest|ratio\w*|dreisatz|proportion\w*|fraction\w*|bruch\w*)\b/i,
    variants: [
      (diff) => {
        const pct = pick(diff === "Easy" ? [10, 20, 25, 50] : [15, 25, 30, 35, 40, 60]);
        const base = pick([60, 80, 120, 160, 200, 240, 300]);
        const ansVal = (pct / 100) * base;
        const { choices, answerIndex } = uniqueChoices(String(ansVal), [String(ansVal + 10), String(Math.max(5, ansVal - 12)), String(base - ansVal)]);
        return {
          tag: "Percentages",
          question: `What is ${pct}% of ${base}?`,
          choices, answerIndex,
          explanation: `${pct}% of ${base} = ${(pct / 100)} × ${base} = ${ansVal}.`,
        };
      },
      () => {
        const price = pick([40, 60, 80, 100, 120, 200]);
        const disc = pick([10, 20, 25, 30]);
        const finalP = price * (1 - disc / 100);
        const { choices, answerIndex } = uniqueChoices(`$${finalP}`, [`$${price - disc}`, `$${(price * disc) / 100}`, `$${finalP + 8}`]);
        return {
          tag: "Discounts",
          question: `An item costs $${price} and is ${disc}% off. What is the sale price?`,
          choices, answerIndex,
          explanation: `${disc}% of $${price} is $${(price * disc) / 100}. Subtracting gives $${price} - $${(price * disc) / 100} = $${finalP}.`,
        };
      },
    ],
  },
  {
    id: "statistics",
    label: "Statistics & Probability",
    re: /\b(statistics|statistik|stochastik|mean|median|mode|mittelwert|durchschnitt|probability|wahrscheinlichkeit)\b/i,
    variants: [
      () => {
        const nums = [randInt(4, 10), randInt(11, 16), randInt(17, 22), randInt(23, 28), randInt(29, 35)];
        const median = nums[2];
        const scrambled = shuffle(nums);
        const { choices, answerIndex } = uniqueChoices(String(median), [String(nums[1]), String(nums[3]), String(median + 2)]);
        return {
          tag: "Statistics (Median)",
          question: `Find the median of: ${scrambled.join(", ")}`,
          choices, answerIndex,
          explanation: `Sort ascending (${nums.join(", ")}); the middle value is ${median}.`,
        };
      },
      () => {
        const m = randInt(8, 20);
        const nums = [m - 4, m - 2, m, m + 2, m + 4];
        const { choices, answerIndex } = uniqueChoices(String(m), [String(m + 2), String(m - 2), String(m + 4)]);
        return {
          tag: "Statistics (Mean)",
          question: `What is the arithmetic mean (average) of ${shuffle(nums).join(", ")}?`,
          choices, answerIndex,
          explanation: `Sum = ${m * 5}. Dividing by 5 values gives mean = ${m}.`,
        };
      },
    ],
  },
  {
    id: "calculus",
    label: "Calculus",
    re: /\b(calculus|derivative\w*|ableitung\w*|differenti\w*|integral\w*|stammfunktion|power\s+rule)\b/i,
    variants: [
      (diff) => {
        const a = diff === "Easy" ? randInt(2, 5) : randInt(2, 9);
        const n = diff === "Easy" ? randInt(2, 4) : randInt(3, 7);
        const k = randInt(2, 9);
        const ans = `${a * n}x^${n - 1} + ${k}`;
        const { choices, answerIndex } = uniqueChoices(ans, [`${a * n}x^${n} + ${k}`, `${a}x^${n - 1} + ${k}`, `${a * (n - 1)}x^${n - 1}`]);
        return {
          tag: "Derivatives",
          question: `Find the derivative f'(x) of f(x) = ${a}x^${n} + ${k}x - 4:`,
          choices, answerIndex,
          explanation: `By the power rule d/dx(x^n) = n·x^(n-1): f'(x) = ${ans}.`,
        };
      },
      () => {
        const n = randInt(2, 5);
        const coeff = (n + 1) * randInt(1, 3);
        const ans = `${coeff / (n + 1)}x^${n + 1} + C`;
        const { choices, answerIndex } = uniqueChoices(ans, [`${coeff}x^${n + 1} + C`, `${coeff * n}x^${n - 1} + C`, `${coeff / (n + 1)}x^${n} + C`]);
        return {
          tag: "Integrals",
          question: `Compute the indefinite integral: ∫ ${coeff}x^${n} dx`,
          choices, answerIndex,
          explanation: `Increase exponent by 1 and divide by the new exponent (${n + 1}): ${ans}.`,
        };
      },
    ],
  },
];

function matchSpecificMathTopics(text) {
  return MATH_TOPICS.filter((t) => t.re.test(text));
}

function isGenericMathRequest(text) {
  return /\b(math|mathematics|mathe|mathematik|mathearbeit|arithmetic|rechnen)\b/i.test(text);
}

function generateStrictMathQuestions(contextText, count, difficulty) {
  const matched = matchSpecificMathTopics(contextText);
  // STRICT: If 1 or more specific math topics matched (e.g. ONLY "quadratic equations" or "Pythagorean theorem"),
  // ONLY generate questions from those exact matched topics—NEVER mix in unrelated math subjects!
  const pool = matched.length >= 1 ? matched : (isGenericMathRequest(contextText) ? MATH_TOPICS : []);
  if (!pool.length) return { questions: [], matchedLabels: [] };

  const qs = [];
  const used = new Set();
  for (let attempt = 0; attempt < count * 8 && qs.length < count; attempt++) {
    const topicObj = pool[attempt % pool.length];
    const variantFn = topicObj.variants[Math.floor(attempt / pool.length) % topicObj.variants.length];
    const item = variantFn(difficulty);
    if (!used.has(item.question)) {
      used.add(item.question);
      qs.push(item);
    }
  }
  return { questions: qs, matchedLabels: matched.map((m) => m.label) };
}

// ------------------------------------------------------------------ Document & Live Web Text Question Extractor
function cleanSentence(s) {
  return String(s || "")
    .replace(/\[Page \d+\]/g, " ")
    .replace(/\[[^\]]+\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function trimClean(str, max = 120) {
  const s = String(str || "").trim();
  return s.length <= max ? s : s.slice(0, max).replace(/\s+\S*$/, "") + "...";
}

function extractTermDefinitions(text) {
  const pairs = [];
  const seen = new Set();
  const lines = String(text || "").split(/\r?\n/);

  // Pattern 1: "Term: Definition" or "- Term — Definition" (English & German Unicode letters!)
  for (const rawLine of lines) {
    const line = rawLine.replace(/^[-*•\d.)\s]+/, "").trim();
    const m = line.match(/^(\p{L}[\p{L}\p{N}\s/()'-]{2,46})\s*(?::|—|–| - )\s*([^.\n]{16,210})/u);
    if (m) {
      const term = m[1].trim();
      const def = cleanSentence(m[2]);
      if (!/^(note|example|chapter|unit|section|page|summary|review|question|answer|step|hinweis|beispiel|kapitel|seite|aufgabe|thema)$/i.test(term) && !seen.has(term.toLowerCase())) {
        seen.add(term.toLowerCase());
        pairs.push({ term, def });
      }
    }
  }

  // Pattern 2: "X is/are/was/refers to/ist/sind Y." inside prose sentences
  const sentences = cleanSentence(text).split(/(?<=[.!?])\s+/);
  for (const s of sentences) {
    if (s.length < 35 || s.length > 230) continue;
    const m = s.match(/^(?:The\s+|A\s+|An\s+|Der\s+|Die\s+|Das\s+)?(\p{Lu}[\p{L}\p{N}\s'-]{2,38})\s+(is|are|was|were|refers to|means|represents|measures|describes|ist|sind|bezeichnet)\s+(.{18,165})[.!?]?$/u);
    if (m) {
      const term = m[1].trim();
      const def = cleanSentence(m[3]).replace(/[.!?]+$/, "");
      if (term.split(" ").length <= 4 && !/^(This|That|These|Those|It|There|Here|They|He|She|However|Although|Because|Some|Many|Most|Both|Each|All|Such|Other|Several|Diese|Dieser|Dieses|Man|Es)\b/i.test(term) && !seen.has(term.toLowerCase())) {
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
    if (s.length < 35 || s.length > 220) continue;
    const m = s.match(/\b(1[4-9]\d{2}|20[0-2]\d)\b/);
    if (m && /\b(in|on|born|founded|released|launched|signed|started|ended|began|established|discovered|invented|published|built|created|war|battle|treaty|wurde|begann|endete)\b/i.test(s)) {
      facts.push({ year: Number(m[1]), sentence: s });
    }
  }
  return facts;
}

function extractClozeFacts(text, topicKeywords = []) {
  const cloze = [];
  const sentences = cleanSentence(text).split(/(?<=[.!?])\s+/);
  // Prefer sentences that explicitly reference the requested topic keywords!
  const ranked = sentences
    .filter((s) => s.length >= 42 && s.length <= 205)
    .map((s) => {
      const low = s.toLowerCase();
      const hits = topicKeywords.filter((k) => low.includes(k)).length;
      return { s, hits };
    })
    .sort((a, b) => b.hits - a.hits);

  for (const { s } of ranked) {
    const words = s.split(/\s+/);
    let target = null;
    for (let i = 2; i < words.length - 1; i++) {
      const w = words[i].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      if (w.length >= 6 && /^\p{L}[\p{L}-]+$/u.test(w) && !/^(however|because|through|between|against|without|another|several|million|billion|century|general|usually|including|different|important|following|example|während|zwischen|beispiel)$/i.test(w)) {
        target = w;
        if (/^\p{Lu}/u.test(w)) break;
      }
    }
    if (target) {
      const blanked = s.replace(new RegExp(`\\b${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`), "________");
      if (blanked !== s) cloze.push({ target, blanked, sentence: s });
    }
  }
  return cloze;
}

function extractTrueFalseQuestions(text, topicLabel, limit = 2) {
  const sentences = cleanSentence(text)
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.length >= 45 && s.length <= 185 && !/\?$/.test(s));
  const out = [];
  for (const s of shuffle(sentences)) {
    if (out.length >= limit) break;
    // Flip a clean factual statement with a subtle negation ~50% of the time
    const makeFalse = Math.random() < 0.5 && /\b(is|are|was|were|has|have)\s+(?!not\b)/i.test(s);
    const stmt = makeFalse ? s.replace(/\b(is|are|was|were|has|have)\s+/i, "$1 not ") : s;
    out.push({
      tag: "True or False",
      question: `True or False (about ${topicLabel}): "${stmt}"`,
      choices: ["True", "False"],
      answerIndex: makeFalse ? 1 : 0,
      explanation: makeFalse ? `False — the verified fact states: ${s}` : `True — ${s}`,
    });
  }
  return out;
}

function buildTextGroundedQuestions(sourceText, topicLabel, count, difficulty) {
  const qs = [];
  const usedQ = new Set();
  const topicKws = (String(topicLabel || "").toLowerCase().match(/\p{L}{3,}/gu) || []);
  const defs = extractTermDefinitions(sourceText);
  const years = extractYearFacts(sourceText);
  const clozes = extractClozeFacts(sourceText, topicKws);

  const allTerms = defs.map((d) => d.term).concat(clozes.map((c) => c.target));
  const allDefs = defs.map((d) => d.def);

  // 1. Term-Definition questions
  for (const d of shuffle(defs)) {
    if (qs.length >= Math.ceil(count * 0.5)) break;
    const askTerm = defs.length >= 4 && Math.random() < 0.5;
    if (askTerm) {
      const distractors = shuffle(allTerms.filter((t) => t.toLowerCase() !== d.term.toLowerCase()));
      if (distractors.length < 3) continue;
      const { choices, answerIndex } = uniqueChoices(d.term, distractors);
      const qText = `Which concept from ${topicLabel} matches this description: "${trimClean(d.def, 140)}"?`;
      if (!usedQ.has(qText)) {
        usedQ.add(qText);
        qs.push({ tag: "Concept Check", question: qText, choices, answerIndex, explanation: `${d.term}: ${d.def}.` });
      }
    } else if (allDefs.length >= 3) {
      const distractors = shuffle(allDefs.filter((x) => x.toLowerCase() !== d.def.toLowerCase())).map((x) => trimClean(x, 120));
      const ans = trimClean(d.def, 120);
      const { choices, answerIndex } = uniqueChoices(ans, distractors);
      const qText = `According to ${topicLabel}, what is ${d.term}?`;
      if (!usedQ.has(qText)) {
        usedQ.add(qText);
        qs.push({ tag: "Definition", question: qText, choices, answerIndex, explanation: `${d.term} — ${d.def}.` });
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
      qs.push({ tag: "Timeline", question: qText, choices, answerIndex, explanation: y.sentence });
    }
  }

  // 3. Cloze / Key-Term Recall questions
  const wordPool = Array.from(new Set(
    (sourceText.match(/\b\p{L}[\p{L}-]{5,22}\b/gu) || []).filter((w) => !/^(however|because|through|between|against|without|another|several|including|different|important|following)$/i.test(w))
  ));
  for (const cl of shuffle(clozes)) {
    if (qs.length >= count) break;
    const sameCase = wordPool.filter((w) => w.toLowerCase() !== cl.target.toLowerCase() && (/^\p{Lu}/u.test(cl.target) ? /^\p{Lu}/u.test(w) : /^\p{Ll}/u.test(w)));
    const distractors = shuffle(sameCase.length >= 3 ? sameCase : wordPool.filter((w) => w.toLowerCase() !== cl.target.toLowerCase()));
    if (distractors.length < 3) continue;
    const { choices, answerIndex } = uniqueChoices(cl.target, distractors);
    const qText = `Complete this fact about ${topicLabel}: "${cl.blanked}"`;
    if (!usedQ.has(qText)) {
      usedQ.add(qText);
      qs.push({ tag: "Key Fact", question: qText, choices, answerIndex, explanation: cl.sentence });
    }
  }

  // 4. Fill any remaining slots with verified True/False checks directly on the topic text
  if (qs.length < count) {
    const tf = extractTrueFalseQuestions(sourceText, topicLabel, count - qs.length);
    for (const q of tf) {
      if (!usedQ.has(q.question)) {
        usedQ.add(q.question);
        qs.push(q);
      }
    }
  }

  return qs.slice(0, count);
}

export async function generateInteractiveQuiz({ topic, count = 6, difficulty = "Medium", attachments = [], fetchTopicResearch }) {
  const safeCount = Math.min(12, Math.max(3, Number(count) || 6));
  const validAttachments = (attachments || []).filter(
    (a) => a?.content && a.content.trim().length >= 25 && !a.content.trim().startsWith("(Could not extract selectable text")
  );
  const combinedAttText = validAttachments.map((a) => String(a.content || "").trim()).join("\n\n").trim();

  // Case A: Built strictly from uploaded study guide / PDF / notes!
  if (combinedAttText.length >= 25) {
    const fileLabel = validAttachments.length === 1 ? validAttachments[0].name : `${validAttachments.length} uploaded files`;
    const mathScan = combinedAttText + " " + (topic || "") + " " + fileLabel;
    const matchedMath = matchSpecificMathTopics(mathScan);
    const isMathGuide = matchedMath.length > 0 || isGenericMathRequest(mathScan);
    const questions = [];

    if (isMathGuide) {
      // Prioritize exact matched math topics detected inside the uploaded PDF + definitions from the PDF!
      const docDefCount = Math.max(1, Math.floor(safeCount * 0.35));
      const textQs = buildTextGroundedQuestions(combinedAttText, fileLabel, docDefCount, difficulty);
      questions.push(...textQs);

      const mathRes = generateStrictMathQuestions(mathScan, safeCount - questions.length, difficulty);
      questions.push(...mathRes.questions);

      const topicSub = mathRes.matchedLabels.length
        ? `Topics from ${fileLabel}: ${mathRes.matchedLabels.join(", ")} • ${difficulty}`
        : `Generated from ${fileLabel} • ${difficulty}`;

      return {
        title: `${validAttachments[0].name.replace(/\.[^.]+$/, "")} Quiz`,
        subtitle: topicSub,
        sourceLabel: `Study Guide: ${fileLabel}`,
        difficulty,
        sources: [],
        questions: questions.slice(0, safeCount),
      };
    }

    // Non-math uploaded PDF / study guide
    const textQs = buildTextGroundedQuestions(combinedAttText, fileLabel, safeCount, difficulty);
    return {
      title: topic && !/study\s*guide|pdf|file/i.test(topic) ? `${topic} Quiz` : `${validAttachments[0].name.replace(/\.[^.]+$/, "")} Quiz`,
      subtitle: `Generated directly from ${fileLabel} • ${difficulty}`,
      sourceLabel: `Study Guide: ${fileLabel}`,
      difficulty,
      sources: [],
      questions: textQs.slice(0, safeCount),
    };
  }

  // Case B: Specific Math Topic(s) requested (strictly locked to the requested math topic!)
  const directMathMatches = matchSpecificMathTopics(topic);
  if (directMathMatches.length > 0 || isGenericMathRequest(topic)) {
    const mathRes = generateStrictMathQuestions(topic, safeCount, difficulty);
    const matchedNote = mathRes.matchedLabels.length ? mathRes.matchedLabels.join(", ") : topic;
    return {
      title: `${topic} Quiz`,
      subtitle: `Focused on ${matchedNote} • ${difficulty}`,
      sourceLabel: `LemAI Math Quiz (${matchedNote})`,
      difficulty,
      sources: [],
      questions: mathRes.questions.slice(0, safeCount),
    };
  }

  // Case C: Any Open Non-Math Topic via Live Web Research (NEVER falls back to unrelated math!)
  const research = fetchTopicResearch ? await fetchTopicResearch(topic) : null;
  if (research?.text) {
    const webQs = buildTextGroundedQuestions(research.text, research.title, safeCount, difficulty);
    if (webQs.length >= 1) {
      return {
        title: `${research.title} Quiz`,
        subtitle: `Grounded in live web facts about ${research.title} • ${difficulty}`,
        sourceLabel: `Web Research: ${research.title}`,
        difficulty,
        sources: research.sources || [],
        questions: webQs.slice(0, safeCount),
      };
    }
  }

  // Honest message instead of random unrelated math questions if offline/unrecognized topic
  return {
    title: `${topic || "Topic"} Quiz`,
    subtitle: `Could not fetch live facts for "${topic}" — try attaching notes or checking spelling`,
    sourceLabel: "LemAI Quiz",
    difficulty,
    sources: [],
    questions: [],
  };
}
