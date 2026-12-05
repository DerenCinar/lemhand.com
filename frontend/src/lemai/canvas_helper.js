// Compositional prompt grounding + open-topic extraction + follow-up tweak helper for LemAI Canvas v3.
// Matches the copy-conditioned `# Layout | Color / # Brand / # Headline / # Tagline / # Items` format
// trained into lemai-canvas.lmai v3 so ANY user topic is faithfully reflected on the page.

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

const STORE_CATALOGS = [
  {
    re: /\b(cars?|autos?|vehicles?|dealership|motors?|trucks?|suvs?|supercars?)\b/i,
    topic: "Cars",
    brand: "AutoDrive Car Shop",
    headline: "Shop Cars",
    items: [
      "Apex GT Coupe::$38,900::Turbocharged 2-door sports coupe with adaptive handling.",
      "Terra EV SUV::$44,500::All-electric AWD family SUV with 340-mile range.",
      "Urban Compact S::$22,400::Fuel-efficient hatchback crafted for daily city driving.",
      "Summit 4x4 Truck::$49,800::Heavy-duty off-road pickup with full towing package.",
    ],
  },
  {
    re: /\b(shoes?|sneakers?|footwear|boots?|kicks)\b/i,
    topic: "Shoes",
    brand: "StrideLab Shoes",
    headline: "Shop Shoes",
    items: [
      "AeroRun Pro::$129::Breathable marathon sneaker with responsive foam.",
      "Street Classic Low::$89::Clean everyday leather sneaker with retro trim.",
      "TrailGrip Mid::$145::Waterproof hiking shoe built for rocky trails.",
      "CloudSlip Knit::$74::Lightweight slip-on trainer for all-day comfort.",
    ],
  },
  {
    re: /\b(skateboards?|skate|longboards?)\b/i,
    topic: "Skateboards",
    brand: "StreetDeck Skate Shop",
    headline: "Shop Skateboards",
    items: [
      "Street Maple Deck::$68::7-ply Canadian maple deck with medium concave.",
      "Cruiser Complete::$129::Smooth-riding cruiser with soft 60mm street wheels.",
      "Pro Alloy Trucks::$54::Lightweight forged trucks built for clean grinds.",
      "Grip & Bearings Kit::$29::ABEC-9 precision bearings plus laser-cut grip tape.",
    ],
  },
  {
    re: /\b(laptops?|computers?|pcs?|notebooks?|tech|electronics?|phones?)\b/i,
    topic: "Laptops",
    brand: "NovaTech Store",
    headline: "Shop Tech & Laptops",
    items: [
      "NovaBook Air 14::$999::Slim aluminum laptop with 18-hour battery life.",
      "ProStation 16::$1,899::Creator workstation built for 3D and coding.",
      "Blade Gaming 15::$1,499::165Hz display with dedicated ray-tracing GPU.",
      "StudyBook Mini::$549::Compact everyday laptop with fast NVMe SSD.",
    ],
  },
  {
    re: /\b(bikes?|bicycles?|cycles?|cycling)\b/i,
    topic: "Bikes",
    brand: "Velocity Bikes",
    headline: "Shop Bikes",
    items: [
      "AeroRoad Carbon::$1,250::Featherweight carbon road bike built for speed.",
      "RidgeTrail MTB::$890::Trail-ready mountain bike with hydraulic brakes.",
      "CityGlide E-Bike::$1,490::Pedal-assist commuter bike with 50-mile range.",
      "Boardwalk Cruiser::$420::Relaxed upright cruiser for coastal paths.",
    ],
  },
  {
    re: /\b(games?|video\s*games?|consoles?)\b/i,
    topic: "Games",
    brand: "PixelVault Game Shop",
    headline: "Shop Games",
    items: [
      "Cyber Drift 2099::$29::Neon arcade street racer with split-screen.",
      "Starlight Odyssey::$49::Open-world space RPG with branching stories.",
      "Shadow Arena::$19::Fast competitive squad shooter with custom maps.",
      "Cozy Harbor::$15::Relaxing island builder and fishing sim.",
    ],
  },
  {
    re: /\b(coffee|espresso|roast|beans|latte)\b/i,
    topic: "Coffee",
    brand: "RoastCraft Coffee",
    headline: "Shop Coffee",
    items: [
      "Midnight Espresso::$16::Rich dark roast with chocolate and caramel notes.",
      "Sunrise Blonde::$15::Bright light roast with citrus and honey hints.",
      "Velvet Cold Brew::$18::Smooth coarse-ground blend crafted for iced coffee.",
      "Pour-Over Kit::$42::Glass dripper, carafe, and filters included.",
    ],
  },
  {
    re: /\b(clothes?|clothing|fashion|apparel|hoodies?|shirts?|streetwear|jackets?)\b/i,
    topic: "Fashion",
    brand: "UrbanThread Shop",
    headline: "Shop Fashion",
    items: [
      "Oversized Hoodie::$64::Heavyweight brushed cotton fleece hoodie.",
      "Denim Work Jacket::$98::Structured vintage-wash jacket with metal snaps.",
      "Everyday Cargo Pant::$72::Relaxed tapered fit with utility pockets.",
      "Canvas Cap::$28::Embroidered low-profile cap in washed twill.",
    ],
  },
  {
    re: /\b(guitars?|instruments?|amps?)\b/i,
    topic: "Guitars",
    brand: "ChordWorks Music Shop",
    headline: "Shop Guitars",
    items: [
      "Sunburst Strat Electric::$599::Classic triple-pickup solid-body electric guitar.",
      "Spruce Acoustic Dreadnought::$429::Warm resonant spruce top acoustic.",
      "Studio Bass 4-String::$549::Punchy active-EQ bass built for live gigs.",
      "Practice Amp 25W::$149::Compact modeling amp with built-in reverb.",
    ],
  },
  {
    re: /\b(books?|novels?|bookstore|comics?|manga)\b/i,
    topic: "Books",
    brand: "PageTurner Books",
    headline: "Shop Books",
    items: [
      "Stars Beyond Orbit::$18::Gripping sci-fi adventure across uncharted moons.",
      "Mastering Python::$34::Hands-on guide to building real projects from scratch.",
      "The Quiet Orchard::$16::Mystery set in a small coastal town.",
      "World History Atlas::$29::Illustrated guide to ancient and modern civilizations.",
    ],
  },
  {
    re: /\b(plants?|flowers?|bonsai|succulents?|garden|nursery)\b/i,
    topic: "Plants",
    brand: "GreenHouse Plants",
    headline: "Shop Plants",
    items: [
      "Monstera Deliciosa::$34::Lush tropical indoor plant in a ceramic pot.",
      "Snake Plant::$22::Low-maintenance air-purifying plant for any room.",
      "Mini Bonsai Tree::$48::Sculpted tabletop juniper bonsai with care guide.",
      "Succulent Trio::$19::Three hardy desert succulents in stone planters.",
    ],
  },
];

const CUISINE_CATALOGS = [
  {
    re: /\b(sushi|ramen|japanese|noodles?)\b/i,
    brand: "Sakura Sushi",
    items: [
      "Salmon Nigiri::$12::Fresh Atlantic salmon over seasoned rice.",
      "Dragon Roll::$16::Shrimp tempura topped with avocado.",
      "Spicy Tuna Roll::$14::Chopped tuna with chili mayo.",
      "Miso Ramen::$15::Rich broth with noodles and soft egg.",
    ],
  },
  {
    re: /\b(pizza|italian|pasta)\b/i,
    brand: "SliceHouse Pizza",
    items: [
      "Margherita Pie::$14::Fresh mozzarella and basil.",
      "Pepperoni Fire::$17::Crispy pepperoni with hot honey.",
      "Truffle Mushroom::$18::Roasted mushrooms and garlic cream.",
      "Garlic Knots::$7::Warm oven-baked knots with marinara.",
    ],
  },
  {
    re: /\b(taco|mexican|burrito)\b/i,
    brand: "Taco Fuego",
    items: [
      "Street Carne Asada::$13::Grilled steak with onion and cilantro.",
      "Crispy Baja Fish::$14::Beer-battered cod with lime crema.",
      "Al Pastor Plate::$13::Spit-roasted pork with charred pineapple.",
      "Churros & Chocolate::$8::Warm cinnamon churros with dip.",
    ],
  },
  {
    re: /\b(bakery|cake|pastry|pastries|donut|donuts|dessert|croissant)\b/i,
    brand: "Maple Bakery",
    items: [
      "Butter Croissant::$5::Flaky golden French-style pastry.",
      "Blueberry Muffin::$4::Fresh baked with streusel topping.",
      "Sourdough Loaf::$9::Artisan country sourdough.",
      "Cinnamon Roll::$6::Swirled brioche with vanilla glaze.",
    ],
  },
  {
    re: /\b(burger|burgers|fries|diner)\b/i,
    brand: "FlameGrill Burgers",
    items: [
      "Classic Smash Burger::$12::Double seared beef patties with melted cheddar.",
      "Crispy Chicken Deluxe::$13::Buttermilk crispy chicken with house pickles.",
      "Loaded Truffle Fries::$7::Golden shoestring fries with parmesan and herbs.",
      "Vanilla Bean Shake::$6::Thick hand-spun milkshake topped with cream.",
    ],
  },
];

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function titleCase(s) {
  return String(s || "")
    .trim()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

function cleanTextForHeader(s, maxLen = 90) {
  return String(s || "")
    .replace(/[\r\n|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function detectColor(text) {
  const s = String(text || "");
  for (const [re, name] of COLOR_ALIASES) {
    if (re.test(s)) return name;
  }
  return null;
}

// Extract the clean core subject/topic from ANY open-ended prompt:
// e.g. "Create a website about dinosaurs in purple" -> "Dinosaurs"
// e.g. "Make a skateboard shop website" -> "Skateboard"
function extractTopicPhrase(rawPrompt) {
  let s = String(rawPrompt || "").trim();
  // Remove leading command verbs
  s = s.replace(/^(?:please\s+)?(?:can you\s+)?(?:create|make|build|design|generate|code|write|give me)\s+/i, "");
  // Remove leading articles / website filler
  s = s.replace(/^(?:a|an|the|me a|me an|my)\s+/i, "");
  // Strip "in/with/on <color>" phrases BEFORE stripping individual color words so no trailing "in" remains
  s = s.replace(/\b(?:in|with|on)\s+(?:a\s+)?(?:dark\s+|light\s+)?(?:green|blue|purple|red|orange|pink|yellow|cyan|emerald|neon|light|dark)(?:\s+(?:color|theme|mode|style|background))?\b/gi, " ");
  // Remove standalone color & generic style adjectives
  s = s.replace(/\b(?:dark|light|bright|modern|cool|nice|clean|simple|awesome|interactive|responsive|green|blue|purple|red|orange|pink|yellow|cyan|emerald|neon)\b/gi, " ");
  // If "about X" or "for X" or "where you can buy X" exists, focus on X
  const aboutM = s.match(/\b(?:about|for|featuring|dedicated to|all about|where you can buy|to buy|to sell)\s+(.+)$/i);
  if (aboutM) {
    s = aboutM[1];
  }
  // Strip generic page nouns & dangling prepositions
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
    let phrase = unquoted[1]
      .replace(/\s+(?:in|with|on)\s+(?:a\s+)?(?:dark\s+|light\s+)?(?:green|emerald|lime|mint|blue|navy|sky|purple|violet|indigo|red|crimson|orange|pink|rose|yellow|gold|cyan|teal|aqua|light|white|dark|black)(?:\s+(?:color|theme|text|font|background|mode|style))?[\s.!?]*$/i, "")
      .replace(/\s+(?:color|theme|page|webpage|website)[\s.!?]*$/i, "")
      .replace(/^["'“]|["'”.,]+$/g, "")
      .trim();
    if (phrase.length >= 1 && phrase.length <= 80) {
      return phrase === phrase.toLowerCase() ? titleCase(phrase) : phrase;
    }
  }

  const known = raw.match(/\b(hello world|coming soon|under construction|happy birthday|stay determined|game over|level up)\b/i);
  if (known) return titleCase(known[1]);
  return null;
}

function tryFollowUpEdit(rawPrompt, existingHtml) {
  if (!existingHtml || !/<html[\s>]/i.test(existingHtml) || !/<\/html>/i.test(existingHtml)) {
    return null;
  }
  const low = rawPrompt.trim().toLowerCase();

  const isNewSite = /\b(new|another|different|instead|build a|create a|make a|website|webpage|page for|app for)\b/i.test(low)
    && !/\b(make it|change|switch|turn|update|tweak|recolor)\b/i.test(low);
  if (isNewSite) return null;

  // 1. Instant theme / color swap ("make it purple", "change color to red")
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

  // 2. Instant heading / title rename ("change the title to X")
  const textChange = rawPrompt.match(/^(?:change|update|set)\s+(?:the\s+)?(?:title|heading|headline|text)\s+to\s+["'“]?([^"'”\n]{1,80})["'”]?[.!?]?$/i);
  if (textChange) {
    const nextTitle = textChange[1].trim();
    const esc = escapeHtml(nextTitle);
    const updated = existingHtml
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

function buildCompositionalPrompt({ layout, color, brand, headline, tagline, items }) {
  return (
    `# Layout: ${layout} | Color: ${color}\n` +
    `# Brand: ${cleanTextForHeader(brand, 60)}\n` +
    `# Headline: ${cleanTextForHeader(headline, 70)}\n` +
    `# Tagline: ${cleanTextForHeader(tagline, 120)}\n` +
    `# Items: ${items.map((x) => cleanTextForHeader(x, 110)).join(" | ")}\n` +
    `<!doctype html>\n`
  );
}

export function analyzeCanvasRequest(rawPrompt, existingHtml = "") {
  const clean = String(rawPrompt || "").trim();

  const tweak = tryFollowUpEdit(clean, existingHtml);
  if (tweak) return tweak;

  const explicitColor = detectColor(clean);
  const color = explicitColor || "green";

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
    && !/\b(store|shop|buy|sell|cart|calculator|todo|to-do|timer|pomodoro|tic|snake|memory|clicker|draw|sketch|quiz|clock|restaurant|menu|pricing|portfolio|gaming|blog|dashboard|music)\b/i.test(clean)
  );

  // 1. Simple Text / Message Page
  if (looksSimpleText) {
    layout = "simple-text";
    brand = phrase;
    headline = phrase;
    tagline = "Clean, centered, and styled to match your requested color.";
    items = [phrase];
    customPhrase = phrase;
  }
  // 2. Playable Games (Snake, Memory, Tic-Tac-Toe, Clicker)
  else if (/\b(snake)\b/i.test(clean)) {
    layout = "game-snake";
    brand = "Neon Snake";
    headline = "Neon Snake";
    tagline = "Use arrow keys or WASD to eat food and grow your snake.";
    items = ["Snake", "Arrows", "Score", "Restart"];
  } else if (/\b(memory|card\s*match|matching\s*game|flip\s*card)\b/i.test(clean)) {
    layout = "game-memory";
    brand = "Memory Match";
    headline = "Memory Card Game";
    tagline = "Flip two cards at a time to match all pairs.";
    items = ["Memory", "Cards", "Pairs", "Moves"];
  } else if (/\b(tic[\s-]?tac[\s-]?toe|ttt)\b/i.test(clean)) {
    layout = "game-ttt";
    brand = "Tic-Tac-Toe";
    headline = "Tic-Tac-Toe";
    tagline = "Playable 2-player Tic-Tac-Toe.";
    items = ["X", "O", "Restart"];
  } else if (/\b(clicker|idle\s*game|tap\s*game|counter\s*game)\b/i.test(clean)) {
    layout = "clicker";
    const thing = topic !== "Creative Showcase" ? topic.split(" ")[0] : "Cookie";
    brand = `${thing} Clicker`;
    headline = `${thing} Clicker`;
    tagline = `Click and upgrade your ${thing.toLowerCase()} power.`;
    items = [thing, "Click", "Upgrade"];
  }
  // 3. Utility Apps (Calculator, Todo, Timer, Draw, Clock, Music, Quiz, Dashboard)
  else if (/\b(calculator|calc)\b/i.test(clean)) {
    layout = "calculator";
    brand = "Calculator";
    headline = "Calculator";
    tagline = "Interactive arithmetic calculator.";
    items = ["Add", "Subtract", "Multiply", "Divide"];
  } else if (/\b(todo|to-do|task\s*list|checklist|tasks)\b/i.test(clean)) {
    layout = "todo";
    brand = "Todo List";
    headline = "Todo List";
    tagline = "Add, check off, and remove tasks.";
    items = ["Add", "Toggle", "Delete"];
  } else if (/\b(timer|pomodoro|countdown|stopwatch)\b/i.test(clean)) {
    layout = "timer";
    const minM = clean.match(/\b(\d{1,2})\s*(?:min|minute)/i);
    const mins = minM ? minM[1] : "25";
    brand = "Focus Timer";
    headline = "Focus Timer";
    tagline = `${mins}-minute countdown timer.`;
    items = [`${mins} min`, "Start", "Pause", "Reset"];
  } else if (/\b(draw|drawing|sketch|paint|whiteboard|doodle)\b/i.test(clean)) {
    layout = "draw";
    brand = "Sketch Pad";
    headline = "Sketch Pad";
    tagline = "Freehand canvas drawing pad.";
    items = ["Draw", "Color", "Clear"];
  } else if (/\b(clock|live\s*time|digital\s*time)\b/i.test(clean)) {
    layout = "clock";
    brand = "Live Clock";
    headline = "Live Clock";
    tagline = "Real-time digital clock.";
    items = ["Hours", "Minutes", "Seconds"];
  } else if (/\b(music\s*player|beat\s*maker|audio\s*player|lofi|synth|playlist\s*player)\b/i.test(clean)) {
    layout = "music";
    brand = "PulseBeat Player";
    headline = "PulseBeat Player";
    tagline = "Pick a track and press Play to hear live synthesized melodies.";
    items = ["Midnight Lofi::220", "Neon Drive::262", "Solar Drift::294", "Rainy Keys::330"];
  } else if (/\b(quiz|trivia|flashcards?)\b/i.test(clean)) {
    layout = "quiz";
    const qTopic = topic !== "Creative Showcase" ? topic : "Trivia";
    brand = `${qTopic} Quiz`;
    headline = `${qTopic} Quiz`;
    tagline = `Test your ${qTopic.toLowerCase()} knowledge.`;
    items = [qTopic, "Questions", "Score"];
  } else if (/\b(dashboard|analytics|stats|tracker)\b/i.test(clean)) {
    layout = "dashboard";
    const dTopic = topic !== "Creative Showcase" ? topic : "Analytics";
    brand = `${dTopic} Dashboard`;
    headline = `${dTopic} Overview`;
    tagline = `Track live ${dTopic.toLowerCase()} stats and switch timeframes.`;
    items = ["Total", "Active", "Growth", "Chart"];
  }
  // 4. Online Store / Shop / E-Commerce (BEFORE pricing so "car shop" NEVER triggers pricing!)
  else if (/\b(buy|sell|shop|store|dealership|showroom|ecommerce|e-commerce|marketplace|merch|boutique|catalog)\b/i.test(clean)) {
    layout = "store";
    const matched = STORE_CATALOGS.find((c) => c.re.test(clean));
    if (matched) {
      topic = matched.topic;
      brand = matched.brand;
      headline = matched.headline;
      tagline = `Browse featured ${matched.topic.toLowerCase()}, search items, and add favorites to your cart.`;
      items = matched.items;
    } else {
      const prod = topic !== "Creative Showcase" ? topic : "Featured Goods";
      brand = `${prod} Shop`;
      headline = `Shop ${prod}`;
      tagline = `Browse featured ${prod.toLowerCase()}, search items, and add favorites to your cart.`;
      items = [
        `${prod} Pro::$79::Top-rated ${prod.toLowerCase()} edition crafted for daily use.`,
        `${prod} Classic::$49::Timeless design with dependable quality and comfort.`,
        `${prod} Deluxe::$119::Upgraded bundle with premium materials and finish.`,
        `${prod} Starter Kit::$29::Everything you need to get started right away.`,
      ];
    }
  }
  // 5. Restaurant / Food Menu
  else if (/\b(restaurant|menu|pizza|sushi|ramen|taco|burger|bakery|diner|bistro|cafe|food)\b/i.test(clean)) {
    layout = "restaurant";
    const matched = CUISINE_CATALOGS.find((c) => c.re.test(clean));
    if (matched) {
      brand = matched.brand;
      headline = matched.brand;
      items = matched.items;
    } else {
      const rName = topic !== "Creative Showcase" ? `${topic} Kitchen` : "Bistro Verde";
      brand = rName;
      headline = rName;
      items = [
        "House Special::$16::Chef's signature favorite with fresh herbs.",
        "Crispy Garden Bowl::$14::Roasted seasonal vegetables over warm grains.",
        "Spicy Fire Plate::$18::Char-grilled perfection topped with house sauce.",
        "Warm Chocolate Cake::$9::Rich molten cake served with vanilla cream.",
      ];
    }
    tagline = "Freshly prepared daily — click any dish to add to your order.";
  }
  // 6. Gaming Website / Portal / Arcade / Esports
  else if (/\b(gaming|gamer|esports|arcade|video\s*game|game\s*hub|game\s*site|game\s*website|minecraft|roblox|fortnite|valorant)\b/i.test(clean)) {
    layout = "gaming";
    const customGame = clean.match(/\b(minecraft|roblox|fortnite|valorant|zelda|undertale|mario|pokemon|retro|indie|esports)\b/i);
    if (customGame) {
      const g = titleCase(customGame[1]);
      brand = `${g} Gaming Hub`;
      headline = `Play ${g} Without Limits`;
      items = [
        `${g} Arena::Action::Competitive multiplayer matches with live rankings.`,
        `${g} Odyssey::RPG::Explore custom worlds, quests, and community servers.`,
        `${g} Rush::Racing::High-speed challenges and time-trial leaderboards.`,
        `${g} Creator Pack::Indie::Community-built maps, mods, and mini-games.`,
      ];
    } else {
      brand = "Vortex Gaming";
      headline = "Play Without Limits";
      items = [
        "Cyber Drift 2099::Racing::Fast-paced neon street racing with live leaderboards.",
        "Starlight Odyssey::RPG::Open-world sci-fi adventure with branching quests.",
        "Shadow Arena::Action::Competitive squad shooter with custom arenas.",
        "Pixel Quest::Indie::Handcrafted retro dungeon adventure with boss fights.",
      ];
    }
    tagline = "Filter genres, launch featured titles, and track your favorites live.";
  }
  // 7. Blog / News / Magazine
  else if (/\b(blog|news|magazine|journal|articles?)\b/i.test(clean)) {
    layout = "blog";
    const bTopic = topic !== "Creative Showcase" ? topic : "Tech";
    brand = `${bTopic} Journal`;
    headline = `Stories About ${bTopic}`;
    tagline = `Fresh articles, guides, and deep dives on ${bTopic.toLowerCase()}.`;
    items = [
      `Getting Started with ${bTopic}::A practical beginner guide with real examples.`,
      `Why ${bTopic} Keeps Evolving::Key trends shaping ${bTopic.toLowerCase()} this year.`,
      `5 ${bTopic} Tips Everyone Should Know::Quick habits that make a big difference.`,
      `Inside the ${bTopic} Community::Stories from creators and fans worldwide.`,
    ];
  }
  // 8. Portfolio / Resume / Personal Website
  else if (/\b(portfolio|resume|cv|about\s*me|personal\s*(?:site|page|website)|developer\s*(?:site|page))\b/i.test(clean)) {
    layout = "portfolio";
    const nameM = clean.match(/\bfor\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/);
    const person = nameM ? nameM[1].trim() : "Alex Rivera";
    brand = `${person} Portfolio`;
    headline = `Hi, I'm ${person}`;
    tagline = "Full-Stack Developer crafting fast web apps, games, and creative digital tools.";
    items = ["Web App One", "Game Project Two", "Open Tool Three", "Contact Me"];
  }
  // 9. Pricing / Subscription Page (ONLY when explicitly asked for pricing/plans/subscriptions!)
  else if (/\b(pricing|plans?|tiers?|subscriptions?)\b/i.test(clean)) {
    layout = "pricing";
    const pName = topic !== "Creative Showcase" ? topic : "NovaCloud";
    brand = `${pName} Pricing`;
    headline = `${pName} Pricing`;
    tagline = "Compare subscription plans.";
    items = ["Starter $0", "Pro $12", "Team $29"];
  }
  // 10. OPEN-ENDED ANY-TOPIC WEBSITE (NEVER snaps to LemHand Studio!)
  else {
    layout = "topic";
    brand = `${topic} Hub`;
    headline = `Everything About ${topic}`;
    tagline = `Curated guides, interactive highlights, and community favorites for ${topic.toLowerCase()}.`;
    items = [
      `${topic} Guide::Essential overview and starter tips for ${topic.toLowerCase()}.`,
      `Top ${topic} Picks::Hand-selected highlights loved by enthusiasts.`,
      `${topic} Facts::Interesting insights and key details to explore.`,
      `${topic} Community::Join discussions, events, and weekly showcases.`,
    ];
  }

  const spec = {
    instantEdit: false,
    layout,
    type: layout,
    color,
    explicitColor,
    topic,
    brand,
    title: brand,
    headline,
    tagline,
    items,
    customPhrase,
    prompt: "",
  };
  spec.prompt = buildCompositionalPrompt(spec);
  return spec;
}

// Optional live Wikipedia enrichment for open-topic sites (e.g. "Make a website about Mars" or "about dinosaurs")
export async function enrichCanvasSpecWithFacts(spec, lookupFn) {
  if (!spec || spec.instantEdit || spec.layout !== "topic" || !lookupFn) return spec;
  if (!spec.topic || spec.topic === "Creative Showcase") return spec;
  try {
    const info = await lookupFn(spec.topic);
    if (info?.summary && info.summary.length > 40) {
      const sentences = info.summary
        .replace(/\s+/g, " ")
        .split(/(?<=[.!?])\s+/)
        .filter((s) => s.length >= 20);
      if (sentences[0]) {
        spec.tagline = cleanTextForHeader(sentences[0], 118);
      }
      if (sentences.length >= 2) {
        spec.items[0] = `${spec.topic} Overview::${cleanTextForHeader(sentences[1], 88)}`;
      }
      if (sentences.length >= 3) {
        spec.items[2] = `${spec.topic} Facts::${cleanTextForHeader(sentences[2], 88)}`;
      }
      spec.prompt = buildCompositionalPrompt(spec);
    }
  } catch { /* ignore network errors */ }
  return spec;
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

  // Guarantee exact title & brand copy for open-ended unseen words
  if (spec.brand) {
    const escBrand = escapeHtml(spec.brand);
    html = html.replace(/<title>[^<]*<\/title>/i, `<title>${escBrand}</title>`);
    if (spec.layout === "store" || spec.layout === "gaming" || spec.layout === "topic") {
      html = html.replace(/(<(?:header|nav)[^>]*>\s*<strong>)[^<]*(<\/strong>)/i, `$1${escBrand}$2`);
    }
  }

  // Guarantee exact headline on simple-text, topic, store, gaming, blog, restaurant
  if (spec.headline && ["simple-text", "topic", "store", "gaming", "blog", "restaurant", "clicker", "quiz", "dashboard"].includes(spec.layout)) {
    const escHead = escapeHtml(spec.headline);
    html = html.replace(/<h1(\b[^>]*)>[^<]*<\/h1>/i, `<h1$1>${escHead}</h1>`);
  }

  return html;
}
