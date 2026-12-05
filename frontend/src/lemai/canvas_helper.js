// Prompt conditioning + post-generation guard + instant follow-up tweak helper for LemAI Canvas v2.
// Aligns user requests with the structured `# Type | Color | Title` header trained into lemai-canvas.lmai.

export const CANVAS_COLORS = {
  green:  { bg: "#0b110e", card: "#141f18", acc: "#22c55e", fg: "#eef7f1", muted: "#93a89b" },
  blue:   { bg: "#0b1220", card: "#132036", acc: "#38bdf8", fg: "#f0f9ff", muted: "#94a3b8" },
  purple: { bg: "#0f0b1a", card: "#1b1430", acc: "#a855f7", fg: "#f5f3ff", muted: "#a79ec0" },
  red:    { bg: "#140a0d", card: "#241218", acc: "#ef4444", fg: "#fff1f2", muted: "#bfa0a8" },
  orange: { bg: "#160d0a", card: "#261611", acc: "#f97316", fg: "#fff7ed", muted: "#c7a999" },
  pink:   { bg: "#170b14", card: "#291423", acc: "#ec4899", fg: "#fdf2f8", muted: "#c4a3b8" },
  yellow: { bg: "#141208", card: "#24200f", acc: "#eab308", fg: "#fefce8", muted: "#bdb591" },
  cyan:   { bg: "#081316", card: "#102429", acc: "#06b6d4", fg: "#ecfeff", muted: "#94b5bd" },
  light:  { bg: "#f8fafc", card: "#ffffff", acc: "#2563eb", fg: "#0f172a", muted: "#64748b" },
  dark:   { bg: "#0e1012", card: "#181b1f", acc: "#4ade80", fg: "#f3f4f6", muted: "#9ca3af" },
};

const COLOR_ALIASES = [
  [/\b(green|emerald|lime|mint|forest)\b/i, "green"],
  [/\b(blue|navy|sky|cobalt|azure)\b/i, "blue"],
  [/\b(purple|violet|indigo|lavender|magenta)\b/i, "purple"],
  [/\b(red|crimson|scarlet|ruby|maroon)\b/i, "red"],
  [/\b(orange|tangerine|coral|peach)\b/i, "orange"],
  [/\b(pink|rose|fuchsia)\b/i, "pink"],
  [/\b(yellow|gold|golden|amber)\b/i, "yellow"],
  [/\b(cyan|teal|aqua|turquoise)\b/i, "cyan"],
  [/\b(light|white|bright|day)\b/i, "light"],
  [/\b(dark|black|midnight|night)\b/i, "dark"],
];

const STORE_CATALOG_MAP = [
  { re: /\b(cars?|autos?|vehicles?|dealership|motors?|trucks?|suvs?)\b/i, kind: "cars", title: "AutoDrive Motors" },
  { re: /\b(shoes?|sneakers?|footwear|boots?|kicks)\b/i, kind: "shoes", title: "StrideLab Footwear" },
  { re: /\b(laptops?|computers?|pcs?|notebooks?|tech|electronics?)\b/i, kind: "laptops", title: "NovaTech Store" },
  { re: /\b(bikes?|bicycles?|cycles?|cycling)\b/i, kind: "bikes", title: "Velocity Cycles" },
  { re: /\b(books?|novels?|bookstore|reading)\b/i, kind: "books", title: "PageTurner Books" },
  { re: /\b(games?|video\s*games?|gaming)\b/i, kind: "games", title: "PixelVault Games" },
  { re: /\b(coffee|espresso|roast|beans|latte)\b/i, kind: "coffee", title: "RoastCraft Coffee" },
  { re: /\b(plants?|flowers?|bonsai|succulents?|garden|nursery)\b/i, kind: "plants", title: "GreenHouse Shop" },
];

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function titleCaseIfLower(s) {
  const clean = String(s || "").trim();
  if (!clean) return clean;
  if (clean === clean.toLowerCase()) {
    return clean.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
  }
  return clean;
}

export function detectColor(text) {
  const s = String(text || "");
  for (const [re, name] of COLOR_ALIASES) {
    if (re.test(s)) return name;
  }
  return null;
}

function extractSimplePhrase(text) {
  const raw = String(text || "").trim();

  // Explicit quotes first: Make a page that says "Hello World" in green
  const quoted = raw.match(/(?:says?|saying|displays?|shows?|reads?|text|message|title|heading)\s+["'“]([^"'”]{1,80})["'”]/i);
  if (quoted) return quoted[1].trim();

  // Unquoted: Make the page that says hello world in green
  const unquoted = raw.match(/(?:\bsays?\b|\bsaying\b|\bdisplays?\b|\bshows?\b|\breads?\b)\s+(.+)/i);
  if (unquoted) {
    let phrase = unquoted[1]
      .replace(/\s+(?:in|with|on)\s+(?:a\s+)?(?:dark\s+|light\s+)?(?:green|emerald|lime|mint|blue|navy|sky|purple|violet|indigo|red|crimson|orange|pink|rose|yellow|gold|cyan|teal|aqua|light|white|dark|black)(?:\s+(?:color|theme|text|font|background|mode|style))?[\s.!?]*$/i, "")
      .replace(/\s+(?:color|theme|page|webpage|website)[\s.!?]*$/i, "")
      .replace(/^["'“]|["'”.,]+$/g, "")
      .trim();
    if (phrase.length >= 1 && phrase.length <= 80) {
      return titleCaseIfLower(phrase);
    }
  }

  // Known phrases mentioned directly without "says"
  const known = raw.match(/\b(hello world|coming soon|under construction|happy birthday|stay determined|welcome to [a-z0-9 ]{2,24}|game over|level up)\b/i);
  if (known) return titleCaseIfLower(known[1]);

  return null;
}

function tryFollowUpEdit(rawPrompt, existingHtml) {
  if (!existingHtml || !/<html[\s>]/i.test(existingHtml) || !/<\/html>/i.test(existingHtml)) {
    return null;
  }
  const low = rawPrompt.trim().toLowerCase();

  // Only treat as follow-up tweak if the user is clearly modifying the current page rather than asking for a brand-new site
  const isNewSite = /\b(new|another|different|instead|build a|create a|make a|website where|webpage for|page for|app for)\b/i.test(low)
    && !/\b(make it|change|switch|turn|update|tweak|recolor)\b/i.test(low);
  if (isNewSite) return null;

  // 1. Color / theme tweak: "make it purple", "change the color to red", "switch to light mode"
  const colorMention = detectColor(low);
  const asksColorChange = colorMention && (
    /^(?:make it|turn it|change(?: the)?(?: color| theme)? to|switch to|use)\s+/i.test(low)
    || /\b(change|make|switch|turn|recolor)\b.{0,24}\b(color|theme|background|mode|green|blue|purple|red|orange|pink|yellow|cyan|light|dark)\b/i.test(low)
  ) && !/\bsays?\b|\btitle\b|\btext\b|\badd\b/i.test(low);

  if (asksColorChange) {
    const nextPal = CANVAS_COLORS[colorMention];
    let updated = existingHtml;
    for (const pal of Object.values(CANVAS_COLORS)) {
      if (updated.toLowerCase().includes(pal.bg.toLowerCase()) && updated.toLowerCase().includes(pal.acc.toLowerCase())) {
        updated = updated
          .replace(new RegExp(pal.bg, "gi"), nextPal.bg)
          .replace(new RegExp(pal.card, "gi"), nextPal.card)
          .replace(new RegExp(pal.acc, "gi"), nextPal.acc)
          .replace(new RegExp(pal.fg, "gi"), nextPal.fg)
          .replace(new RegExp(pal.muted, "gi"), nextPal.muted);
        return {
          instantEdit: true,
          html: updated,
          summary: `Updated the Canvas color theme to ${colorMention}!`,
        };
      }
    }
  }

  // 2. Title / heading text tweak: "change the title to X", "make it say X"
  const textChange = rawPrompt.match(/^(?:change|update|set)\s+(?:the\s+)?(?:title|heading|headline|text)\s+to\s+["'“]?([^"'”\n]{1,80})["'”]?[.!?]?$/i);
  if (textChange) {
    const nextTitle = textChange[1].trim();
    const esc = escapeHtml(nextTitle);
    let updated = existingHtml
      .replace(/<title>[^<]*<\/title>/i, `<title>${esc}</title>`)
      .replace(/<h1(\b[^>]*)>[^<]*<\/h1>/i, `<h1$1>${esc}</h1>`);
    if (updated !== existingHtml) {
      return {
        instantEdit: true,
        html: updated,
        summary: `Updated the page heading to "${nextTitle}".`,
      };
    }
  }

  return null;
}

export function analyzeCanvasRequest(rawPrompt, existingHtml = "") {
  const clean = String(rawPrompt || "").trim();

  // Check for instant surgical follow-up tweaks when a page is already open
  const tweak = tryFollowUpEdit(clean, existingHtml);
  if (tweak) return tweak;

  const explicitColor = detectColor(clean);
  const color = explicitColor || "green";

  let type = "landing";
  let title = "LemHand Studio";
  let customPhrase = null;
  let customStoreItem = null;
  let canonicalRequest = clean;

  // 1. Simple text / message / hello world page
  const phrase = extractSimplePhrase(clean);
  const looksSimpleText = Boolean(phrase) && (
    /\b(says?|saying|displays?|shows?|reads?|hello world|simple page|banner|announcement|coming soon|under construction|happy birthday)\b/i.test(clean)
    && !/\b(store|shop|buy|sell|cart|calculator|todo|to-do|timer|pomodoro|tic|clicker|draw|sketch|quiz|clock|restaurant|menu|pricing|portfolio)\b/i.test(clean)
  );

  if (looksSimpleText) {
    type = "simple-text";
    title = phrase;
    customPhrase = phrase;
    canonicalRequest = `Make a page that says ${phrase} in ${color}.`;
  }
  // 2. Online store / e-commerce (e.g. "A website where you can buy cars")
  else if (/\b(buy|sell|shop|store|dealership|ecommerce|e-commerce|marketplace|merch|cart)\b/i.test(clean)) {
    type = "store";
    const matched = STORE_CATALOG_MAP.find((m) => m.re.test(clean));
    if (matched) {
      title = matched.title;
      canonicalRequest = `A website where you can buy ${matched.kind}.`;
    } else {
      const nounM = clean.match(/\b(?:buy|sell|shop(?:\s+for)?|store(?:\s+for)?)\s+(?:some\s+|cool\s+|custom\s+)?([a-z][a-z0-9 -]{1,24})/i);
      const rawItem = nounM ? nounM[1].replace(/\b(with|in|and|that|for|online|website|webpage|page)\b.*$/i, "").trim() : "items";
      customStoreItem = rawItem || "items";
      title = `${titleCaseIfLower(customStoreItem)} Shop`;
      canonicalRequest = `A website where you can buy ${customStoreItem}.`;
    }
  }
  // 3. Tic-Tac-Toe
  else if (/\b(tic[\s-]?tac[\s-]?toe|ttt)\b/i.test(clean)) {
    type = "game-ttt";
    title = "Tic-Tac-Toe";
    canonicalRequest = `Create a ${color} playable Tic-Tac-Toe game webpage.`;
  }
  // 4. Calculator
  else if (/\b(calculator|calc)\b/i.test(clean)) {
    type = "calculator";
    title = "Calculator";
    canonicalRequest = `Create a ${color} working calculator webpage.`;
  }
  // 5. Todo / Task list
  else if (/\b(todo|to-do|task\s*list|checklist|tasks)\b/i.test(clean)) {
    type = "todo";
    title = "Todo List";
    canonicalRequest = `Build a ${color} interactive to-do list webpage.`;
  }
  // 6. Timer / Pomodoro
  else if (/\b(timer|pomodoro|countdown|stopwatch)\b/i.test(clean)) {
    type = "timer";
    title = "Focus Timer";
    const minM = clean.match(/\b(\d{1,2})\s*(?:min|minute)/i);
    const mins = minM ? minM[1] : "25";
    canonicalRequest = `Make a ${mins}-minute ${color} Pomodoro focus timer webpage.`;
  }
  // 7. Clicker / Counter game
  else if (/\b(clicker|counter|idle\s*game|tap\s*game)\b/i.test(clean)) {
    type = "clicker";
    const itemM = clean.match(/\b(cookie|star|coin|lime|gem|cat|dog|car|pizza|banana)\b/i);
    const item = itemM ? titleCaseIfLower(itemM[1]) : "Cookie";
    title = `${item} Clicker`;
    canonicalRequest = `Make a ${color} ${item} clicker counter game webpage.`;
  }
  // 8. Drawing pad / Sketch / Paint
  else if (/\b(draw|drawing|sketch|paint|whiteboard|doodle)\b/i.test(clean)) {
    type = "draw";
    title = "Sketch Pad";
    canonicalRequest = `Create a ${color} interactive drawing pad canvas webpage.`;
  }
  // 9. Restaurant / Menu
  else if (/\b(restaurant|menu|pizza|ramen|taco|diner|bistro|bakery|cafe|food)\b/i.test(clean)) {
    type = "restaurant";
    const nameM = clean.match(/\bfor\s+([A-Z][A-Za-z0-9 '&-]{1,28})/);
    title = nameM ? nameM[1].trim() : (/\bpizza\b/i.test(clean) ? "SliceHouse Pizza" : /\bramen\b/i.test(clean) ? "Sakura Ramen" : /\btaco\b/i.test(clean) ? "Taco Fuego" : "Bistro Verde");
    canonicalRequest = `Create a restaurant menu website for ${title}.`;
  }
  // 10. Pricing page
  else if (/\b(pricing|plans?|tiers?|subscription)\b/i.test(clean)) {
    type = "pricing";
    const brandM = clean.match(/\bfor\s+([A-Z][A-Za-z0-9 '&-]{1,26})/);
    title = brandM ? `${brandM[1].trim()} Pricing` : "LemHand Pro Pricing";
    canonicalRequest = `Create a ${color} 3-tier pricing page for ${title.replace(/\s+Pricing$/i, "")}.`;
  }
  // 11. Quiz / Trivia
  else if (/\b(quiz|trivia|flashcards?)\b/i.test(clean)) {
    type = "quiz";
    const topicM = clean.match(/\b(science|space|geography|coding|history|math|music|trivia)\b/i);
    const topic = topicM ? titleCaseIfLower(topicM[1]) : "Trivia";
    title = `${topic} Quiz`;
    canonicalRequest = `Create a ${color} interactive ${topic} quiz webpage.`;
  }
  // 12. Digital Clock
  else if (/\b(clock|live\s*time|digital\s*time)\b/i.test(clean)) {
    type = "clock";
    title = "Live Clock";
    canonicalRequest = `Make a live ${color} digital clock webpage.`;
  }
  // 13. Portfolio / Resume
  else if (/\b(portfolio|resume|about\s*me|personal\s*(?:site|page|website)|developer\s*(?:site|page))\b/i.test(clean)) {
    type = "portfolio";
    const nameM = clean.match(/\bfor\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/);
    const person = nameM ? nameM[1].trim() : "Alex Rivera";
    title = `${person} Portfolio`;
    canonicalRequest = `Create a ${color} personal portfolio website for ${person}, a Full-Stack Developer.`;
  }
  // 14. Default Landing Page
  else {
    type = "landing";
    const brandM = clean.match(/\b(?:for|called|named)\s+([A-Z][A-Za-z0-9 '&-]{1,26})/);
    title = brandM ? brandM[1].trim() : "LemHand Studio";
    canonicalRequest = `Create a modern ${color} landing page for ${title}, a web platform.`;
  }

  const prompt =
    `# Request: ${canonicalRequest}\n` +
    `# Type: ${type} | Color: ${color} | Title: ${title}\n` +
    `<!doctype html>\n`;

  return {
    instantEdit: false,
    type,
    color,
    explicitColor,
    title,
    customPhrase,
    customStoreItem,
    prompt,
  };
}

export function applyCanvasPostGuard(rawHtml, spec) {
  let html = String(rawHtml || "").trim();
  if (!/^<!doctype\s+html/i.test(html)) {
    html = "<!doctype html>\n" + html;
  }
  if (!/<\/html>\s*$/i.test(html)) {
    if (!/<\/body>/i.test(html)) html += "\n</body>";
    html += "\n</html>";
  }

  if (!spec) return html;

  // Guarantee exact custom text on simple-text pages (even for phrases never seen in training)
  if (spec.type === "simple-text" && spec.customPhrase) {
    const esc = escapeHtml(spec.customPhrase);
    html = html.replace(/<title>[^<]*<\/title>/i, `<title>${esc}</title>`);
    html = html.replace(/<h1(\b[^>]*)>[^<]*<\/h1>/i, `<h1$1>${esc}</h1>`);
  }

  // Guarantee custom unseen store item heading if user asked to buy something outside the 8 built-in catalogs
  if (spec.type === "store" && spec.customStoreItem) {
    const escTitle = escapeHtml(spec.title);
    const escKind = escapeHtml(titleCaseIfLower(spec.customStoreItem));
    html = html.replace(/<title>[^<]*<\/title>/i, `<title>${escTitle}</title>`);
    html = html.replace(/<header>\s*<strong>[^<]*<\/strong>/i, `<header>\n      <strong>${escTitle}</strong>`);
    html = html.replace(/<h1>\s*Shop\s+[^<]*<\/h1>/i, `<h1>Shop ${escKind}</h1>`);
  }

  return html;
}
