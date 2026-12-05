// Compositional Multi-Style Prompt Grounding + 36-Layout Router + Iterative Editor for LemAI Canvas v4 (42M).
// Matches `# Layout: <layout> | Style: <style> | Color: <color>` trained into lemai-canvas.lmai v4.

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
  dark:   { bg: "#0d0f12", card: "#171a20", acc: "#4ade80", fg: "#f3f4f6", muted: "#9ca3af" },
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

const STYLE_ALIASES = [
  [/\b(glass|glassmorph\w*|frosted|translucent|blur)\b/i, "glass"],
  [/\b(retro|8-?bit|pixel\w*|arcade\s+retro|crt|vintage|nes|terminal)\b/i, "retro"],
  [/\b(cyber\w*|neon|futuristic|sci-?fi|synthwave)\b/i, "cyber"],
  [/\b(minimal\w*|editorial|serif|clean\s+editorial|newspaper)\b/i, "minimal"],
  [/\b(playful|cute|bubbly|fun|cartoon\w*|rounded|kids)\b/i, "playful"],
];

const STORE_CATALOGS = [
  {
    re: /\b(cars?|autos?|vehicles?|dealership|motors?|trucks?|suvs?|supercars?)\b/i,
    topic: "Cars", brand: "AutoDrive Car Shop", headline: "Shop Cars",
    items: [
      "Apex GT Coupe::$38,900::Turbocharged 2-door sports coupe with adaptive handling.",
      "Terra EV SUV::$44,500::All-electric AWD family SUV with 340-mile range.",
      "Urban Compact S::$22,400::Fuel-efficient hatchback crafted for city driving.",
      "Summit 4x4 Truck::$49,800::Heavy-duty off-road pickup with towing package.",
    ],
  },
  {
    re: /\b(shoes?|sneakers?|footwear|boots?|kicks)\b/i,
    topic: "Shoes", brand: "StrideLab Shoes", headline: "Shop Shoes",
    items: [
      "AeroRun Pro::$129::Breathable marathon sneaker with responsive foam.",
      "Street Classic Low::$89::Clean everyday leather sneaker with retro trim.",
      "TrailGrip Mid::$145::Waterproof hiking shoe built for rocky trails.",
      "CloudSlip Knit::$74::Lightweight slip-on trainer for all-day comfort.",
    ],
  },
  {
    re: /\b(skateboards?|skate|longboards?)\b/i,
    topic: "Skateboards", brand: "StreetDeck Skate Shop", headline: "Shop Skateboards",
    items: [
      "Street Maple Deck::$68::7-ply Canadian maple deck with medium concave.",
      "Cruiser Complete::$129::Smooth-riding cruiser with soft 60mm wheels.",
      "Pro Alloy Trucks::$54::Lightweight forged trucks built for clean grinds.",
      "Grip & Bearings Kit::$29::ABEC-9 bearings plus laser-cut grip tape.",
    ],
  },
  {
    re: /\b(laptops?|computers?|pcs?|notebooks?|tech|electronics?|phones?)\b/i,
    topic: "Laptops", brand: "NovaTech Store", headline: "Shop Tech & Laptops",
    items: [
      "NovaBook Air 14::$999::Slim aluminum laptop with 18-hour battery life.",
      "ProStation 16::$1,899::Creator workstation built for 3D and coding.",
      "Blade Gaming 15::$1,499::165Hz display with ray-tracing GPU.",
      "StudyBook Mini::$549::Compact everyday laptop with fast SSD.",
    ],
  },
  {
    re: /\b(bikes?|bicycles?|cycles?|cycling)\b/i,
    topic: "Bikes", brand: "Velocity Bikes", headline: "Shop Bikes",
    items: [
      "AeroRoad Carbon::$1,250::Featherweight carbon road bike built for speed.",
      "RidgeTrail MTB::$890::Trail-ready mountain bike with disc brakes.",
      "CityGlide E-Bike::$1,490::Pedal-assist commuter bike with 50-mile range.",
      "Boardwalk Cruiser::$420::Relaxed upright cruiser for coastal paths.",
    ],
  },
  {
    re: /\b(coffee|espresso|roast|beans|latte)\b/i,
    topic: "Coffee", brand: "RoastCraft Coffee", headline: "Shop Coffee",
    items: [
      "Midnight Espresso::$16::Rich dark roast with chocolate notes.",
      "Sunrise Blonde::$15::Bright light roast with citrus and honey hints.",
      "Velvet Cold Brew::$18::Smooth blend crafted for iced coffee.",
      "Pour-Over Kit::$42::Glass dripper, carafe, and filters included.",
    ],
  },
  {
    re: /\b(clothes?|clothing|fashion|apparel|hoodies?|shirts?|streetwear|jackets?)\b/i,
    topic: "Fashion", brand: "UrbanThread Shop", headline: "Shop Fashion",
    items: [
      "Oversized Hoodie::$64::Heavyweight brushed cotton fleece hoodie.",
      "Denim Work Jacket::$98::Structured vintage-wash jacket with snaps.",
      "Everyday Cargo Pant::$72::Relaxed tapered fit with utility pockets.",
      "Canvas Cap::$28::Embroidered low-profile cap in washed twill.",
    ],
  },
];

function escapeHtml(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function titleCase(s) {
  return String(s || "").trim().replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

function cleanHeader(s, maxLen = 90) {
  return String(s || "").replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function detectColor(text) {
  const s = String(text || "");
  for (const [re, name] of COLOR_ALIASES) if (re.test(s)) return name;
  return null;
}

export function detectStyle(text) {
  const s = String(text || "");
  for (const [re, name] of STYLE_ALIASES) if (re.test(s)) return name;
  return null;
}

function extractTopicPhrase(rawPrompt) {
  let s = String(rawPrompt || "").trim();
  s = s.replace(/^(?:please\s+)?(?:can you\s+)?(?:create|make|build|design|generate|code|write|give me)\s+/i, "");
  s = s.replace(/^(?:a|an|the|me a|me an|my)\s+/i, "");
  s = s.replace(/\b(?:in|with|on)\s+(?:a\s+)?(?:dark\s+|light\s+)?(?:green|blue|purple|red|orange|pink|yellow|cyan|emerald|neon|light|dark)(?:\s+(?:color|theme|mode|style|background))?\b/gi, " ");
  s = s.replace(/\b(?:dark|light|bright|modern|cool|nice|clean|simple|awesome|interactive|responsive|glass|glassmorphism|retro|8-?bit|pixel|cyberpunk|minimalist|playful|bento|green|blue|purple|red|orange|pink|yellow|cyan|emerald|neon)\b/gi, " ");
  const aboutM = s.match(/\b(?:about|for|featuring|dedicated to|all about|where you can buy|to buy|to sell)\s+(.+)$/i);
  if (aboutM) s = aboutM[1];
  s = s
    .replace(/\b(?:website|webpage|web\s*page|web\s*site|web\s*app|site|page|app|shop|store|blog|portal|hub|dashboard|quiz|menu|restaurant|online|please)\b/gi, " ")
    .replace(/\b(?:in|with|on|at|to|from|of|for|the|a|an)\s*$/i, "")
    .replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s || s.length < 2) return "Creative Showcase";
  return titleCase(s.split(" ").slice(0, 4).join(" "));
}

function extractSimplePhrase(text) {
  const raw = String(text || "").trim();
  const quoted = raw.match(/(?:says?|saying|displays?|shows?|reads?|text|message|title|heading)\s+["'“]([^"'”]{1,80})["'”]/i);
  if (quoted) return quoted[1].trim();
  const unquoted = raw.match(/(?:\bsays?\b|\bsaying\b|\bdisplays?\b|\bshows?\b|\breads?\b)\s+(.+)/i);
  if (unquoted) {
    const phrase = unquoted[1]
      .replace(/\s+(?:in|with|on)\s+(?:a\s+)?(?:dark\s+|light\s+)?(?:green|emerald|lime|mint|blue|navy|sky|purple|violet|indigo|red|crimson|orange|pink|rose|yellow|gold|cyan|teal|aqua|light|white|dark|black)(?:\s+(?:color|theme|text|font|background|mode|style))?[\s.!?]*$/i, "")
      .replace(/\s+(?:color|theme|page|webpage|website)[\s.!?]*$/i, "")
      .replace(/^["'“]|["'”.,]+$/g, "")
      .trim();
    if (phrase.length >= 1 && phrase.length <= 80) return phrase === phrase.toLowerCase() ? titleCase(phrase) : phrase;
  }
  const known = raw.match(/\b(hello world|coming soon|under construction|happy birthday|stay determined|game over|level up)\b/i);
  if (known) return titleCase(known[1]);
  return null;
}

// ================================================================
// TRUE ITERATIVE FOLLOW-UP EDITS ON OPEN CANVAS PAGE
// ================================================================
function tryIterativeFollowUpEdit(rawPrompt, existingHtml) {
  if (!existingHtml || !/<html[\s>]/i.test(existingHtml) || !/<\/html>/i.test(existingHtml)) return null;
  const low = rawPrompt.trim().toLowerCase();

  const looksBrandNew = /\b(new\s+(?:website|page|game|app|store)|build\s+a|create\s+a|make\s+a\s+(?!contact|dark|light|faster|slower|harder|easier|new\s+card|new\s+item)|website\s+(?:where|about|for))\b/i.test(low)
    && !/\b(add\s+a|add\s+sound|make\s+it|switch\s+to|turn\s+it|change\s+the|update\s+the|tweak|recolor)\b/i.test(low);
  if (looksBrandNew) return null;

  // 1. Add a Dark / Light Mode Toggle button
  if (/\badd\b.{0,24}\b(dark\s*\/?\s*light|theme\s*toggle|light\s*mode|dark\s*mode)\b/i.test(low)) {
    const snippet = `\n<button id="lem-theme-btn" style="position:fixed;top:12px;right:12px;z-index:99;padding:7px 13px;border-radius:999px;border:1px solid rgba(128,128,128,.4);background:rgba(128,128,128,.2);color:inherit;font-weight:700;cursor:pointer;backdrop-filter:blur(8px);">☀ / 🌙 Theme</button>\n<script>(function(){let lt=false;const b=document.getElementById("lem-theme-btn");if(b)b.onclick=()=>{lt=!lt;document.body.style.filter=lt?"invert(0.92) hue-rotate(180deg)":"";};})();</script>\n</body>`;
    return { instantEdit: true, html: existingHtml.replace(/<\/body>/i, snippet), summary: "Added a working Light / Dark theme toggle button to the top-right of the page!" };
  }

  // 2. Add a Contact / Newsletter Form
  if (/\badd\b.{0,24}\b(contact\s*(?:form|section|us)|newsletter|signup\s*form|email\s*form)\b/i.test(low)) {
    const formHtml = `\n<section id="lem-contact" style="max-width:560px;margin:28px auto 48px;padding:24px;border-radius:18px;border:1px solid rgba(128,128,128,.28);background:rgba(128,128,128,.08);text-align:left;"><h2 style="margin-bottom:10px;">Contact Us</h2><form id="lem-cform" style="display:grid;gap:10px;"><input required placeholder="Your name" style="padding:10px 12px;border-radius:10px;border:1px solid rgba(128,128,128,.3);background:rgba(0,0,0,.2);color:inherit;" /><input required type="email" placeholder="Your email" style="padding:10px 12px;border-radius:10px;border:1px solid rgba(128,128,128,.3);background:rgba(0,0,0,.2);color:inherit;" /><textarea required rows="3" placeholder="Your message..." style="padding:10px 12px;border-radius:10px;border:1px solid rgba(128,128,128,.3);background:rgba(0,0,0,.2);color:inherit;"></textarea><button type="submit" style="padding:10px 18px;border-radius:10px;border:none;background:#22c55e;color:#fff;font-weight:700;cursor:pointer;">Send Message</button><div id="lem-cmsg" style="font-size:0.9rem;font-weight:600;"></div></form></section>\n<script>(function(){const f=document.getElementById("lem-cform");if(f)f.onsubmit=(e)=>{e.preventDefault();document.getElementById("lem-cmsg").textContent="Message sent! Thanks for reaching out.";f.reset();};})();</script>\n</body>`;
    return { instantEdit: true, html: existingHtml.replace(/<\/body>/i, formHtml), summary: "Added a working Contact form section to the bottom of your page!" };
  }

  // 3. Add Web Audio Sound Effects
  if (/\badd\b.{0,24}\b(sound|sfx|audio|beep|music\s*effects?)\b/i.test(low)) {
    const sfx = `\n<script>(function(){let ac=null;const beep=(f)=>{try{ac=ac||new AudioContext();const o=ac.createOscillator(),g=ac.createGain();o.type="triangle";o.frequency.value=f;g.gain.setValueAtTime(0.12,ac.currentTime);g.gain.exponentialRampToValueAtTime(0.001,ac.currentTime+0.12);o.connect(g);g.connect(ac.destination);o.start();o.stop(ac.currentTime+0.13);}catch{}};document.addEventListener("click",(e)=>{if(e.target.closest("button,a,canvas"))beep(520);});window.addEventListener("keydown",(e)=>{if(["Space","ArrowUp","ArrowDown","ArrowLeft","ArrowRight","KeyW","KeyA","KeyS","KeyD"].includes(e.code))beep(360);});})();</script>\n</body>`;
    return { instantEdit: true, html: existingHtml.replace(/<\/body>/i, sfx), summary: "Added live Web Audio sound effects to buttons and game controls!" };
  }

  // 4. Game Speed / Difficulty Tweaks ("make it faster", "harder", "slower", "easier")
  if (/\b(faster|harder|speed\s*up|slower|easier|slow\s*down)\b/i.test(low) && /<script>/i.test(existingHtml)) {
    const faster = /\b(faster|harder|speed\s*up)\b/i.test(low);
    let updated = existingHtml
      .replace(/setInterval\(([^,]+),\s*(\d+)\)/g, (_, fn, ms) => `setInterval(${fn}, ${Math.max(45, Math.round(Number(ms) * (faster ? 0.68 : 1.45)))})`)
      .replace(/\b(vx|vy|dir)\s*=\s*(-?\d+(?:\.\d+)?)/g, (_, v, n) => `${v} = ${(Number(n) * (faster ? 1.35 : 0.72)).toFixed(2)}`);
    if (updated !== existingHtml) {
      return { instantEdit: true, html: updated, summary: faster ? "Cranked up the game speed & difficulty!" : "Slowed down the game speed for an easier pace!" };
    }
  }

  // 5. Switch Visual Style ("make it retro 8-bit", "make it glassmorphism", "make it cyberpunk", "make it minimalist", "make it playful")
  const styleMention = detectStyle(low);
  if (styleMention && /\b(make\s+it|switch\s+to|change\s+(?:the\s+)?style|turn\s+it|style\s+to)\b/i.test(low)) {
    const styleOverrides = {
      retro: `body{font-family:ui-monospace,'Courier New',monospace !important;} .card,.box,.panel{border-radius:0 !important;border-width:3px !important;box-shadow:5px 5px 0 rgba(255,255,255,.25) !important;} button{border-radius:0 !important;text-transform:uppercase !important;}`,
      glass: `.card,.box,.panel{background:rgba(255,255,255,0.08) !important;backdrop-filter:blur(14px) !important;border:1px solid rgba(255,255,255,0.22) !important;border-radius:20px !important;box-shadow:0 12px 32px rgba(0,0,0,.35) !important;}`,
      cyber: `body{background:linear-gradient(160deg,#080614,#030308) !important;} .card,.box,.panel{border-color:#06b6d4 !important;box-shadow:0 0 24px rgba(6,182,212,.35) !important;} h1{text-shadow:0 0 18px rgba(6,182,212,.85) !important;}`,
      minimal: `body{font-family:Georgia,serif !important;} .card,.box,.panel{background:transparent !important;border-radius:6px !important;box-shadow:none !important;}`,
      playful: `body{font-family:'Trebuchet MS',system-ui,sans-serif !important;} .card,.box,.panel{border-radius:28px !important;border-width:2px !important;}`,
    };
    const cssInject = `\n<style id="lem-style-override">${styleOverrides[styleMention]}</style>\n</head>`;
    return { instantEdit: true, html: existingHtml.replace(/<\/head>/i, cssInject), summary: `Switched the visual style to ${styleMention}!` };
  }

  // 6. Add a New Card / Product ("add a card for ..." / "add a product ...")
  const addCardM = rawPrompt.match(/^add\s+(?:a\s+)?(?:new\s+)?(?:card|item|product|feature|section)\s+(?:for|called|named|:)\s+(.+)$/i);
  if (addCardM && /class=["']grid["']/i.test(existingHtml)) {
    const label = escapeHtml(addCardM[1].trim().slice(0, 60));
    const card = `\n      <article class="card"><h3>${label}</h3><p class="desc">Newly added feature item for ${label}.</p></article>\n`;
    const updated = existingHtml.replace(/(<(?:main|section|div)[^>]*class=["'][^"']*grid[^"']*["'][^>]*>)/i, `$1${card}`);
    if (updated !== existingHtml) {
      return { instantEdit: true, html: updated, summary: `Added a new "${addCardM[1].trim()}" card to the grid!` };
    }
  }

  // 7. Color Theme Swap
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
        return { instantEdit: true, html: updated, summary: `Updated the Canvas color theme to ${colorMention}!` };
      }
    }
  }

  // 8. Title / Heading Rename
  const textChange = rawPrompt.match(/^(?:change|update|set)\s+(?:the\s+)?(?:title|heading|headline|text)\s+to\s+["'“]?([^"'”\n]{1,80})["'”]?[.!?]?$/i);
  if (textChange) {
    const nextTitle = textChange[1].trim();
    const esc = escapeHtml(nextTitle);
    const updated = existingHtml
      .replace(/<title>[^<]*<\/title>/i, `<title>${esc}</title>`)
      .replace(/<h1(\b[^>]*)>[^<]*<\/h1>/i, `<h1$1>${esc}</h1>`);
    if (updated !== existingHtml) {
      return { instantEdit: true, html: updated, summary: `Updated the page heading to "${nextTitle}".` };
    }
  }

  return null;
}

function buildCompositionalPrompt({ layout, style, color, brand, headline, tagline, items }) {
  return (
    `# Layout: ${layout} | Style: ${style} | Color: ${color}\n` +
    `# Brand: ${cleanHeader(brand, 60)}\n` +
    `# Headline: ${cleanHeader(headline, 70)}\n` +
    `# Tagline: ${cleanHeader(tagline, 120)}\n` +
    `# Items: ${items.map((x) => cleanHeader(x, 110)).join(" | ")}\n` +
    `<!doctype html>\n`
  );
}

export function analyzeCanvasRequest(rawPrompt, existingHtml = "") {
  const clean = String(rawPrompt || "").trim();

  const tweak = tryIterativeFollowUpEdit(clean, existingHtml);
  if (tweak) return tweak;

  const explicitColor = detectColor(clean);
  const color = explicitColor || "green";
  const explicitStyle = detectStyle(clean);
  const style = explicitStyle || "modern";

  let layout = "topic";
  let brand = "";
  let headline = "";
  let tagline = "";
  let items = [];
  let customPhrase = null;
  let topic = extractTopicPhrase(clean);

  const phrase = extractSimplePhrase(clean);
  const looksSimpleText = Boolean(phrase) && (
    /\b(says?|saying|displays?|shows?|reads?|hello world|simple page|banner|announcement|coming soon|under construction|happy birthday)\b/i.test(clean)
    && !/\b(store|shop|buy|sell|cart|calculator|todo|timer|tic|snake|memory|platformer|shooter|invaders|flappy|pong|breakout|2048|minesweeper|whack|clicker|kanban|habit|piano|palette|typing|notes|expense|draw|quiz|clock|restaurant|pricing|portfolio|gaming|blog|dashboard|music|bento)\b/i.test(clean)
  );

  // 1. Simple Text / Message Page
  if (looksSimpleText) {
    layout = "simple-text"; brand = phrase; headline = phrase; tagline = "Clean centered custom text page."; items = [phrase]; customPhrase = phrase;
  }
  // 2. 12 Playable Arcade & Puzzle Games
  else if (/\b(platformer|mario|jump\s*game|side[\s-]?scroller|jumper)\b/i.test(clean)) {
    layout = "game-platformer"; brand = "Pixel Jumper"; headline = "Pixel Jumper"; tagline = "Jump across platforms and collect coins."; items = ["Platformer", "Jump", "Coins", "Physics"];
  } else if (/\b(space\s*invaders?|shooter|galaga|spaceship\s*game|alien\s*game|blaster)\b/i.test(clean)) {
    layout = "game-shooter"; brand = "Star Blaster"; headline = "Star Blaster"; tagline = "Blast alien waves before they land."; items = ["Shooter", "Aliens", "Lasers", "Score"];
  } else if (/\b(flappy|bird\s*game|endless\s*runner|flap)\b/i.test(clean)) {
    layout = "game-flappy"; brand = "Flappy Dash"; headline = "Flappy Dash"; tagline = "Tap or press Space to fly through gaps."; items = ["Flappy", "Jump", "Pipes", "High Score"];
  } else if (/\b(pong|ping\s*pong|paddle\s*game)\b/i.test(clean)) {
    layout = "game-pong"; brand = "Neon Pong"; headline = "Neon Pong"; tagline = "Classic paddle Pong against a CPU opponent."; items = ["Pong", "Paddle", "CPU", "Score"];
  } else if (/\b(breakout|brick\s*breaker|arkanoid|smash\s*bricks?)\b/i.test(clean)) {
    layout = "game-breakout"; brand = "Brick Breaker"; headline = "Brick Breaker"; tagline = "Smash every brick with your paddle."; items = ["Breakout", "Bricks", "Paddle", "Score"];
  } else if (/\b(2048|tile\s*merge|number\s*puzzle)\b/i.test(clean)) {
    layout = "game-2048"; brand = "2048 Puzzle"; headline = "2048"; tagline = "Slide and merge matching numbers to reach 2048."; items = ["2048", "Tiles", "Arrows", "Puzzle"];
  } else if (/\b(minesweeper|mine\s*sweeper|minefield)\b/i.test(clean)) {
    layout = "game-minesweeper"; brand = "Minesweeper"; headline = "Minesweeper"; tagline = "Clear the 8x8 minefield without hitting a mine."; items = ["Minesweeper", "Flags", "Grid", "Puzzle"];
  } else if (/\b(whack[\s-]?a[\s-]?mole|mole\s*game|whack)\b/i.test(clean)) {
    layout = "game-whack"; brand = "Whack-a-Mole"; headline = "Whack-a-Mole"; tagline = "Whack as many moles as you can before time runs out."; items = ["Whack", "Arcade", "Timer", "Score"];
  } else if (/\b(snake)\b/i.test(clean)) {
    layout = "game-snake"; brand = "Neon Snake"; headline = "Neon Snake"; tagline = "Eat apples and grow your snake."; items = ["Snake", "Arrows", "Score", "Restart"];
  } else if (/\b(memory|card\s*match|matching\s*game|flip\s*card)\b/i.test(clean)) {
    layout = "game-memory"; brand = "Memory Match"; headline = "Memory Card Game"; tagline = "Flip cards and match all pairs."; items = ["Memory", "Cards", "Pairs", "Moves"];
  } else if (/\b(tic[\s-]?tac[\s-]?toe|ttt)\b/i.test(clean)) {
    layout = "game-ttt"; brand = "Tic-Tac-Toe"; headline = "Tic-Tac-Toe"; tagline = "Playable 2-player Tic-Tac-Toe."; items = ["X", "O", "Board", "Restart"];
  } else if (/\b(clicker|idle\s*game|tap\s*game|counter\s*game)\b/i.test(clean)) {
    layout = "clicker"; const thing = topic !== "Creative Showcase" ? topic.split(" ")[0] : "Cookie";
    brand = `${thing} Clicker`; headline = `${thing} Clicker`; tagline = `Click and upgrade your ${thing.toLowerCase()} power.`; items = [thing, "Click", "Upgrade", "Score"];
  }
  // 3. 11 Interactive Web Apps
  else if (/\b(kanban|trello|sprint\s*board|project\s*board)\b/i.test(clean)) {
    layout = "kanban"; brand = "TaskFlow Kanban"; headline = "TaskFlow Kanban"; tagline = "Organize tasks across To Do, In Progress, and Done."; items = ["To Do", "In Progress", "Done", "Kanban"];
  } else if (/\b(habit\s*tracker|habits?|streak\s*tracker)\b/i.test(clean)) {
    layout = "habit"; brand = "Habit Tracker"; headline = "Habit Tracker"; tagline = "Track daily habits and weekly completion streaks."; items = ["Read", "Exercise", "Water", "Code"];
  } else if (/\b(piano|keyboard\s*synth|virtual\s*piano|drum\s*pad|play\s*notes)\b/i.test(clean)) {
    layout = "piano"; brand = "Synth Piano"; headline = "Synth Piano"; tagline = "Play real synthesized piano notes with mouse or keyboard."; items = ["C4", "D4", "E4", "Audio"];
  } else if (/\b(color\s*palette|palette\s*generator|hex\s*colors?|swatch)\b/i.test(clean)) {
    layout = "palette"; brand = "Palette Studio"; headline = "Palette Studio"; tagline = "Generate 5-color palettes and click to copy hex codes."; items = ["Hex", "Colors", "Copy", "Generate"];
  } else if (/\b(typing\s*(?:test|speed|game)|wpm)\b/i.test(clean)) {
    layout = "typing"; brand = "TypeSpeed Test"; headline = "TypeSpeed Test"; tagline = "Measure your live words per minute and accuracy."; items = ["WPM", "Accuracy", "Typing", "Test"];
  } else if (/\b(markdown|notes?\s*app|notepad|note\s*taker)\b/i.test(clean)) {
    layout = "notes"; brand = "Quick Notes"; headline = "Quick Markdown Notes"; tagline = "Write Markdown notes with live formatted preview."; items = ["Notes", "Markdown", "Preview", "Editor"];
  } else if (/\b(expense|bill\s*split|tip\s*calc|split\s*bill)\b/i.test(clean)) {
    layout = "expense"; brand = "SplitBill"; headline = "Bill Splitter"; tagline = "Split restaurant bills and tips evenly."; items = ["Bill", "Tip", "Split", "Total"];
  } else if (/\b(calculator|calc)\b/i.test(clean)) {
    layout = "calculator"; brand = "Calculator"; headline = "Calculator"; tagline = "Working interactive calculator."; items = ["Add", "Sub", "Mul", "Div"];
  } else if (/\b(todo|to-do|task\s*list|checklist|tasks)\b/i.test(clean)) {
    layout = "todo"; brand = "Todo List"; headline = "Todo List"; tagline = "Add, complete, and remove tasks."; items = ["Add", "Toggle", "Delete", "Tasks"];
  } else if (/\b(timer|pomodoro|countdown|stopwatch)\b/i.test(clean)) {
    layout = "timer"; const m = clean.match(/\b(\d{1,2})\s*(?:min|minute)/i)?.[1] || "25";
    brand = "Focus Timer"; headline = "Focus Timer"; tagline = `${m}-minute Pomodoro focus timer.`; items = [`${m}m`, "Start", "Pause", "Reset"];
  } else if (/\b(draw|drawing|sketch|paint|whiteboard|doodle)\b/i.test(clean)) {
    layout = "draw"; brand = "Sketch Pad"; headline = "Sketch Pad"; tagline = "Draw freely with custom color and brush size."; items = ["Draw", "Color", "Brush", "Clear"];
  } else if (/\b(clock|live\s*time|digital\s*time)\b/i.test(clean)) {
    layout = "clock"; brand = "Live Clock"; headline = "Live Clock"; tagline = "Real-time digital clock."; items = ["Time", "Date"];
  } else if (/\b(music\s*player|beat\s*maker|audio\s*player|lofi|playlist\s*player)\b/i.test(clean)) {
    layout = "music"; brand = "PulseBeat Player"; headline = "PulseBeat Player"; tagline = "Web Audio synth playlist player."; items = ["Lofi", "Neon", "Solar", "Keys"];
  } else if (/\b(quiz|trivia|flashcards?)\b/i.test(clean)) {
    layout = "quiz"; const qT = topic !== "Creative Showcase" ? topic : "Trivia";
    brand = `${qT} Quiz`; headline = `${qT} Quiz`; tagline = `Interactive ${qT.toLowerCase()} quiz.`; items = [qT, "Questions", "Score"];
  } else if (/\b(dashboard|analytics|stats|weather\s*app)\b/i.test(clean)) {
    layout = "dashboard"; const dT = topic !== "Creative Showcase" ? topic : "Analytics";
    brand = `${dT} Dashboard`; headline = `${dT} Dashboard`; tagline = `Interactive ${dT.toLowerCase()} stats and charts.`; items = ["Total", "Active", "Growth", "Chart"];
  }
  // 4. Online Store / Shop
  else if (/\b(buy|sell|shop|store|dealership|showroom|ecommerce|e-commerce|marketplace|merch|boutique|catalog)\b/i.test(clean)) {
    layout = "store";
    const matched = STORE_CATALOGS.find((c) => c.re.test(clean));
    if (matched) {
      topic = matched.topic; brand = matched.brand; headline = matched.headline;
      tagline = `Explore curated ${matched.topic.toLowerCase()}, filter instantly, and check out in one click.`;
      items = matched.items;
    } else {
      const prod = topic !== "Creative Showcase" ? topic : "Featured Goods";
      brand = `${prod} Shop`; headline = `Shop ${prod}`;
      tagline = `Explore curated ${prod.toLowerCase()}, filter instantly, and check out in one click.`;
      items = [
        `${prod} Pro::$79::Quality ${prod.toLowerCase()} built for everyday excellence.`,
        `${prod} Classic::$49::Clean dependable ${prod.toLowerCase()} pick.`,
        `${prod} Elite::$119::Premium edition with upgraded materials.`,
        `${prod} Mini::$29::Compact starter edition ready to go.`,
      ];
    }
  }
  // 5. Bento Grid Showcase
  else if (/\b(bento|bento\s*grid)\b/i.test(clean)) {
    layout = "bento"; brand = `${topic} Showcase`; headline = `${topic} Showcase`;
    tagline = `Modern bento-grid showcase built for ${topic.toLowerCase()}.`;
    items = [`Featured ${topic}`, "Live Stats", "Top Picks", "Community"];
  }
  // 6. Restaurant / Food Menu
  else if (/\b(restaurant|menu|pizza|sushi|ramen|taco|burger|bakery|diner|bistro|cafe|food)\b/i.test(clean)) {
    layout = "restaurant";
    brand = /\bsushi\b/i.test(clean) ? "Sakura Sushi" : (/\bpizza\b/i.test(clean) ? "SliceHouse Pizza" : (/\btaco\b/i.test(clean) ? "Taco Fuego" : (/\bbakery\b/i.test(clean) ? "Maple Bakery" : `${topic} Kitchen`)));
    headline = brand; tagline = "Freshly prepared menu with live order tray.";
    items = ["House Special::$14::Chef signature favorite.", "Crispy Bowl::$13::Fresh roasted seasonal mix.", "Spicy Plate::$16::Grilled with house glaze.", "Sweet Treat::$8::Freshly baked dessert."];
  }
  // 7. Gaming Portal / Hub
  else if (/\b(gaming|gamer|esports|arcade|video\s*game|game\s*hub|game\s*site|game\s*website|minecraft|roblox|fortnite)\b/i.test(clean)) {
    layout = "gaming";
    brand = topic !== "Creative Showcase" && !/^gaming$/i.test(topic) ? `${topic} Gaming` : "Vortex Gaming";
    headline = "Play Without Limits"; tagline = "Filter genres, launch featured titles, and track online players.";
    items = ["Cyber Drift::Racing::Exciting racing gameplay.", "Starlight Odyssey::RPG::Exciting rpg gameplay.", "Shadow Arena::Action::Exciting action gameplay.", "Pixel Quest::Indie::Exciting indie gameplay."];
  }
  // 8. Blog / Magazine
  else if (/\b(blog|news|magazine|journal|articles?)\b/i.test(clean)) {
    layout = "blog"; const bT = topic !== "Creative Showcase" ? topic : "Tech";
    brand = `${bT} Journal`; headline = `${bT} Journal`; tagline = `Stories and guides on ${bT.toLowerCase()}.`;
    items = [`Guide to ${bT}::Practical starter walkthrough.`, `${bT} Trends::What is new this year.`, `5 ${bT} Tips::Habits that matter.`];
  }
  // 9. Portfolio
  else if (/\b(portfolio|resume|cv|about\s*me|personal\s*(?:site|page|website))\b/i.test(clean)) {
    layout = "portfolio";
    const person = clean.match(/\bfor\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/)?.[1]?.trim() || "Alex Rivera";
    brand = `${person} Portfolio`; headline = `Hi, I'm ${person}`; tagline = "Personal developer portfolio.";
    items = ["Project 1", "Project 2", "Project 3", "Contact"];
  }
  // 10. Pricing (ONLY when explicitly requested)
  else if (/\b(pricing|plans?|tiers?|subscriptions?)\b/i.test(clean)) {
    layout = "pricing"; const pN = topic !== "Creative Showcase" ? topic : "NovaCloud";
    brand = `${pN} Pricing`; headline = `${pN} Pricing`; tagline = "3-tier subscription plans."; items = ["Starter", "Pro", "Team"];
  }
  // 11. Open-Ended Topic Website
  else {
    layout = "topic"; brand = `${topic} Hub`; headline = `Everything About ${topic}`;
    tagline = `Guides, highlights, and interactive resources for ${topic.toLowerCase()}.`;
    items = [`${topic} Guide::Essential overview.`, `Top ${topic} Picks::Curated highlights.`, `${topic} Facts::Key insights.`, `${topic} Community::Events and tips.`];
  }

  const spec = { instantEdit: false, layout, type: layout, style, color, explicitColor, topic, brand, title: brand, headline, tagline, items, customPhrase, prompt: "" };
  spec.prompt = buildCompositionalPrompt(spec);
  return spec;
}

export async function enrichCanvasSpecWithFacts(spec, lookupFn) {
  if (!spec || spec.instantEdit || (spec.layout !== "topic" && spec.layout !== "bento") || !lookupFn) return spec;
  if (!spec.topic || spec.topic === "Creative Showcase") return spec;
  try {
    const info = await lookupFn(spec.topic);
    if (info?.summary && info.summary.length > 40) {
      const sents = info.summary.replace(/\s+/g, " ").split(/(?<=[.!?])\s+/).filter((s) => s.length >= 20);
      if (sents[0]) spec.tagline = cleanHeader(sents[0], 118);
      if (sents[1]) spec.items[0] = `${spec.topic} Overview::${cleanHeader(sents[1], 88)}`;
      if (sents[2]) spec.items[2] = `${spec.topic} Facts::${cleanHeader(sents[2], 88)}`;
      spec.prompt = buildCompositionalPrompt(spec);
    }
  } catch { /* ignore */ }
  return spec;
}

const STYLE_GUARD_CSS = {
  glass: { check: /backdrop-filter/i, css: `.card,.box,.panel,canvas{backdrop-filter:blur(14px);background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.2);border-radius:20px;box-shadow:0 12px 32px rgba(0,0,0,.35);}` },
  retro: { check: /Courier New|monospace/i, css: `body{font-family:ui-monospace,'Courier New',monospace;} .card,.box,.panel{border-radius:0;border-width:3px;box-shadow:5px 5px 0 rgba(255,255,255,.22);} button{border-radius:0;text-transform:uppercase;letter-spacing:1px;}` },
  cyber: { check: /text-shadow/i, css: `h1{text-shadow:0 0 18px currentColor;} .card,.box,.panel{box-shadow:0 0 22px rgba(6,182,212,.28);}` },
  minimal: { check: /Georgia|serif/i, css: `body{font-family:Georgia,'Times New Roman',serif;} .card,.box,.panel{background:transparent;border-radius:8px;}` },
  playful: { check: /Trebuchet MS/i, css: `body{font-family:'Trebuchet MS',system-ui,sans-serif;} .card,.box,.panel{border-radius:26px;}` },
};

export function applyCanvasPostGuard(rawHtml, spec) {
  let html = String(rawHtml || "").trim();
  if (!/^<!doctype\s+html/i.test(html)) html = "<!doctype html>\n" + html;
  if (!/<\/html>\s*$/i.test(html)) {
    if (!/<\/body>/i.test(html)) html += "\n</body>";
    html += "\n</html>";
  }
  if (!spec) return html;
  if (spec.style && STYLE_GUARD_CSS[spec.style] && !STYLE_GUARD_CSS[spec.style].check.test(html) && /<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, `<style>${STYLE_GUARD_CSS[spec.style].css}</style>\n</head>`);
  }
  if (spec.brand) {
    const escB = escapeHtml(spec.brand);
    html = html.replace(/<title>[^<]*<\/title>/i, `<title>${escB}</title>`);
    if (["store", "gaming", "topic", "bento"].includes(spec.layout)) {
      html = html.replace(/(<(?:header|nav)[^>]*>\s*<strong>)[^<]*(<\/strong>)/i, `$1${escB}$2`);
    }
  }
  if (spec.headline && ["simple-text", "topic", "store", "gaming", "blog", "restaurant", "clicker", "quiz", "dashboard", "bento"].includes(spec.layout)) {
    html = html.replace(/<h1(\b[^>]*)>[^<]*<\/h1>/i, `<h1$1>${escapeHtml(spec.headline)}</h1>`);
  }
  return html;
}
