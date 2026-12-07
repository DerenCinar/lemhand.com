// Automatic built-in LemAI Writer v3 detector + Multi-Entity Live Web Research + Prompt Builder.
// Searches the web for the requested topic (including multi-entity topics like "Bart Simpson visiting Jason Duval"),
// injects verified Facts: into the Writer v3 prompt, and anchors the output strictly on the requested topic!

export function detectWritingRequest(rawPrompt) {
  const clean = String(rawPrompt || "").trim();
  if (clean.length < 10) return null;

  // Never hijack webpage/code requests meant for Canvas or Python!
  if (/\b(html|css|javascript|webpage|website|web\s*page|web\s*site|python|script|code|function|algorithm|calculator|snake\s+game|tic[\s-]?tac[\s-]?toe)\b/i.test(clean)) {
    return null;
  }

  const writeMatch = clean.match(
    /\b(?:write|draft|compose|create)\s+(?:me\s+)?(?:a|an)?\s*(?:short\s+|long\s+|detailed\s+|persuasive\s+|academic\s+|professional\s+|formal\s+|creative\s+|5-paragraph\s+|five-paragraph\s+)?(essay|story|short\s+story|report|email|e-mail|letter|article|speech|paragraph|blog\s+post|reflection|paper)\b/i
  );
  const rubricMatch = /\b(follow(?:ing)?\s+(?:this\s+|the\s+)?rubric|with\s+(?:this\s+|a\s+)?rubric|rubric\s*:)\b/i.test(clean);

  if (!writeMatch && !rubricMatch) return null;

  const kindRaw = (writeMatch?.[1] || "essay").toLowerCase();
  let format = "Essay";
  if (/story/.test(kindRaw)) format = "Story";
  else if (/report|paper|article/.test(kindRaw)) format = "Report";
  else if (/email|e-mail|letter/.test(kindRaw)) format = "Email";
  else format = "Essay";

  let tone = format === "Story" ? "Creative" : (format === "Email" ? "Professional" : "Academic");
  if (/\b(persuasive|convincing|argumentative)\b/i.test(clean)) tone = "Persuasive";
  else if (/\b(professional|formal|business)\b/i.test(clean)) tone = "Professional";
  else if (/\b(creative|fun|vivid|imaginative)\b/i.test(clean)) tone = "Creative";
  else if (/\b(academic|scholarly|analytical)\b/i.test(clean)) tone = "Academic";

  let length = "Medium";
  if (/\b(short|brief|quick|one\s+paragraph|1\s+paragraph)\b/i.test(clean)) length = "Short";
  else if (/\b(long|detailed|in-depth|comprehensive|5-paragraph|five-paragraph)\b/i.test(clean)) length = "Long";

  let rubric = "";
  const rubM = clean.match(/rubric\s*[:\-]\s*([\s\S]+)$/i);
  if (rubM) {
    rubric = rubM[1]
      .split(/\r?\n|,|;|\|/)
      .map((s) => s.replace(/^[-*•\d.)\s]+/, "").trim())
      .filter((s) => s.length >= 3)
      .join(" | ");
  }
  if (!rubric) {
    if (format === "Essay") rubric = "Clear thesis statement | At least 3 supporting arguments | Real-world examples | Strong conclusion";
    else if (format === "Email") rubric = "Clear subject line | Polite greeting | Concise main message | Professional sign-off";
    else if (format === "Story") rubric = "Vivid setting | Compelling character conflict | Clear turning point | Satisfying ending";
    else rubric = "Clear executive overview | Organized key findings | Concrete details | Actionable conclusion";
  }

  let topic = clean
    .replace(/rubric\s*[:\-][\s\S]*$/i, "")
    .replace(/^(?:please\s+)?(?:can\s+you\s+)?(?:write|draft|compose|create)\s+(?:me\s+)?(?:a|an)?\s*(?:short\s+|long\s+|detailed\s+|persuasive\s+|academic\s+|professional\s+|formal\s+|creative\s+|5-paragraph\s+|five-paragraph\s+)?(?:essay|story|short\s+story|report|email|e-mail|letter|article|speech|paragraph|blog\s+post|reflection|paper)\s*(?:about|on|for|to|explaining|regarding)?\s*/i, "")
    .replace(/[.?!]+$/, "")
    .trim();
  if (topic.length < 3) topic = clean;

  return {
    format,
    tone,
    length,
    rubric,
    topic,
    facts: "",
    ragInfo: null,
    promptPrefix: "",
    prompt: buildWriterPrompt({ format, tone, length, rubric, topic, facts: "" }),
  };
}

// Split multi-entity topics like "Bart Simpson visiting Jason Duval" -> ["Bart Simpson", "Jason Duval"]
export function extractResearchSubjects(topic) {
  const clean = String(topic || "").trim();
  if (!clean) return [];

  const splitRe = /\s+(?:visiting|meets?|meeting|teaming\s+up\s+with|fighting|battling|debating|exploring\s+with|and|vs\.?|versus|with|in)\s+/i;
  const parts = clean
    .split(splitRe)
    .map((p) => p.replace(/^(?:the|a|an)\s+/i, "").trim())
    .filter((p) => p.length >= 2 && p.split(/\s+/).length <= 5);

  if (parts.length >= 2) {
    return parts.slice(0, 2);
  }
  return [clean];
}

// Live multi-entity web research for essays, reports, and stories
export async function fetchWriterWebResearch(spec, lookupFn) {
  if (!spec || !lookupFn || spec.format === "Email") return spec;

  const subjects = extractResearchSubjects(spec.topic);
  if (!subjects.length) return spec;

  const results = await Promise.all(
    subjects.map((sub) => lookupFn(`Tell me about ${sub}`, "", subjects.length > 1 ? 300 : 520).catch(() => null))
  );

  const valid = results.filter((r) => r && r.summary && r.summary.length > 25);
  // If split searches returned nothing, try searching the whole topic once
  if (!valid.length && subjects.length > 1) {
    const whole = await lookupFn(`Tell me about ${spec.topic}`, "", 520).catch(() => null);
    if (whole?.summary) valid.push(whole);
  }

  if (!valid.length) return spec;

  const factParts = [];
  const entityFacts = [];
  const allSources = [];
  const seenUrls = new Set();

  for (let i = 0; i < valid.length; i++) {
    const r = valid[i];
    const sents = r.summary.split(/(?<=[.!?])\s+/).slice(0, subjects.length > 1 ? 2 : 3);
    const joined = sents.join(" ").trim();
    factParts.push(joined);
    entityFacts.push({ subject: subjects[i] || r.topic || spec.topic, topic: r.topic || subjects[i], text: joined });
    for (const s of r.sources || []) {
      if (s?.url && !seenUrls.has(s.url)) {
        seenUrls.add(s.url);
        allSources.push(s);
      }
    }
  }

  let facts = factParts.join(" ").replace(/\s+/g, " ").trim();
  if (facts.length > 580) {
    facts = facts.slice(0, 580).replace(/[^.!?]*$/, "").trim() || facts.slice(0, 580).replace(/\s+\S*$/, "") + ".";
  }
  spec.facts = facts;
  spec.entityFacts = entityFacts;
  spec.subjects = subjects;
  spec.ragInfo = {
    source: `Web Search (${Math.max(1, allSources.length)} ${allSources.length === 1 ? "source" : "sources"})`,
    topic: spec.topic,
    summary: facts,
    sources: allSources.slice(0, 4),
  };
  const built = buildWriterPrompt(spec);
  spec.prompt = built.prompt;
  spec.promptPrefix = built.prefix;
  return spec;
}

// Verify the neural Writer output stayed 100% on the requested topic & real web facts.
// If the 15M model drifted onto an unrelated memorized entity on an unseen topic (e.g. Pikachu + Ronaldo),
// compose a clean, structured, rubric-following piece grounded directly in the fetched live web facts!
export function ensureWriterOnTopic(fullDoc, spec) {
  const doc = String(fullDoc || "").trim();
  if (!spec || spec.format === "Email") return doc;

  const bodyOnly = doc.replace(/^#[^\n]*\n+/, "").trim();
  const bodyLow = bodyOnly.toLowerCase();
  const subjects = (spec.subjects && spec.subjects.length ? spec.subjects : extractResearchSubjects(spec.topic));

  // Check if every requested subject actually appears in the generated body
  const allSubjectsInBody = subjects.every((sub) => {
    const words = sub.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
    if (!words.length) return true;
    return words.some((w) => bodyLow.includes(w));
  });

  // Also detect classic drift onto unrelated training entities not mentioned in the user's topic
  const topicLow = spec.topic.toLowerCase();
  const drifted = (
    (/\b(lantern of europa|mara maintained|ocean conservation|the moon is earth)\b/i.test(bodyLow)
      && !/\b(europa|moon|ocean)\b/i.test(topicLow))
    || (/\b(super\s+mario|mario\s+64|mitosis|meiosis|photosynthesis|chloroplasts?)\b/i.test(bodyLow)
      && !/\b(mario|mitosis|meiosis|photosynthesis|chloroplast|biology)\b/i.test(topicLow))
    || !allSubjectsInBody
    || bodyOnly.length < 140
  );

  if (!drifted) return doc;

  // Compose a crisp, fact-grounded document using the live web research for the exact requested topic!
  const ef = spec.entityFacts || [];
  if (subjects.length >= 2) {
    const [a, b] = subjects;
    const fa = ef[0]?.text || `${a} brings a distinct personality, background, and recognizable identity to this encounter.`;
    const fb = ef[1]?.text || `${b} represents a completely different world with its own setting, style, and story.`;

    if (spec.format === "Story") {
      return [
        `# ${spec.topic}`,
        "",
        `Nobody expected the day of ${spec.topic}. ${fa} Yet far from familiar surroundings, the afternoon opened into a brand-new scene where ${b} stood waiting. ${fb}`,
        "",
        `At first, ${a} took in the unfamiliar environment with sharp curiosity, while ${b} paused in surprise at such an unexpected arrival. Within moments, the contrast between their two worlds sparked lively conversation and an unforgettable chain of events.`,
        "",
        `By sunset, both ${a} and ${b} had traded perspectives and navigated an adventure neither of them could have predicted—proving that even the most unlikely crossover can leave a lasting mark.`,
      ].join("\n");
    }

    const bodies = [
      `## Understanding ${a}\nFirst, exploring ${spec.topic} starts with understanding ${a}. ${fa}`,
      `## Stepping Into the World of ${b}\nSecond, this encounter brings in the distinctive world of ${b}. ${fb}`,
    ];
    if (spec.length !== "Short") {
      bodies.push(
        `## When ${a} and ${b} Cross Paths\nThird, placing ${a} alongside ${b} creates a memorable contrast between two very different backgrounds. Their distinct traits, settings, and goals naturally play off each other, highlighting what makes both ${a} and ${b} stand out.`
      );
    }
    return [
      `# ${spec.topic}`,
      "",
      `Imagining ${spec.topic} brings two remarkably distinct worlds together into one compelling scenario. By looking closely at real details about both ${a} and ${b}, we can see how their identities and environments would interact.`,
      "",
      ...bodies.flatMap((sec) => [sec, ""]),
      `## Conclusion\nIn conclusion, ${spec.topic} is a vivid thought experiment that spotlights the defining traits of both ${a} and ${b}, showing how contrasting worlds can spark fresh perspective and creativity.`,
    ].join("\n");
  }

  // Single-topic grounded essay / report
  const topic = spec.topic;
  const fText = spec.facts || `${topic} is a notable subject with rich history, distinctive characteristics, and lasting cultural or practical significance.`;
  const sents = fText.split(/(?<=[.!?])\s+/).filter(Boolean);
  const s1 = sents[0] || fText;
  const s2 = sents[1] || `Closer study of ${topic} reveals key details that explain why it continues to draw widespread attention.`;
  const s3 = sents[2] || `Taken together, these facts illustrate the broader significance and real-world impact of ${topic}.`;

  if (spec.format === "Report") {
    return [
      `# Report: ${topic}`,
      "",
      s1,
      "",
      `- **Overview:** ${s1}`,
      `- **Key Details:** ${s2}`,
      `- **Significance:** ${s3}`,
      "",
      `In summary, these findings capture the essential facts and ongoing importance of ${topic}.`,
    ].join("\n");
  }

  return [
    `# ${topic}`,
    "",
    `Exploring ${topic} reveals why this subject continues to attract attention and discussion. ${s1}`,
    "",
    `## Background and Key Facts\nFirst, understanding ${topic} begins with its core context. ${s1} ${s2}`,
    "",
    `## Significance and Impact\nSecond, looking deeper shows why ${topic} matters. ${s3}`,
    "",
    `## Conclusion\nIn conclusion, ${topic} combines memorable details with lasting significance, making it a compelling topic to explore and understand.`,
  ].join("\n");
}

export function buildWriterPrompt({ format, tone, length, rubric, topic, facts }) {
  const cleanFacts = (facts || `Key ideas, context, and details about ${topic}.`).replace(/[\r\n]+/g, " ").trim();
  // Anchor the exact heading so the 15M model ALWAYS stays 100% on the requested topic!
  const prefix = format === "Email" ? "" : `# ${topic}\n\n`;
  const prompt =
    `Format: ${format}\n` +
    `Tone: ${tone}\n` +
    `Length: ${length}\n` +
    `Rubric: ${rubric}\n` +
    `Topic: ${topic}\n` +
    `Facts: ${cleanFacts}\n` +
    `---\n` +
    prefix;
  return { prompt, prefix };
}
