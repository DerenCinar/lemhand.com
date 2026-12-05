// Automatic built-in LemAI Writer detector & prompt builder.
// Lets users write naturally ("write an essay on...", "draft an email to...", "write a story about...")
// without needing /write — still powered by the separate lemai-writer.lmai model while responding as LemAI!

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

  // Extract inline rubric if provided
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

  // Extract clean topic
  let topic = clean
    .replace(/rubric\s*[:\-][\s\S]*$/i, "")
    .replace(/^(?:please\s+)?(?:can\s+you\s+)?(?:write|draft|compose|create)\s+(?:me\s+)?(?:a|an)?\s*(?:short\s+|long\s+|detailed\s+|persuasive\s+|academic\s+|professional\s+|formal\s+|creative\s+|5-paragraph\s+|five-paragraph\s+)?(?:essay|story|short\s+story|report|email|e-mail|letter|article|speech|paragraph|blog\s+post|reflection|paper)\s*(?:about|on|for|to|explaining|regarding)?\s*/i, "")
    .trim();
  if (topic.length < 3) topic = clean;

  const prompt =
    `Format: ${format}\n` +
    `Tone: ${tone}\n` +
    `Length: ${length}\n` +
    `Rubric: ${rubric}\n` +
    `Topic: ${topic}\n---\n`;

  return { format, tone, length, rubric, topic, prompt };
}
