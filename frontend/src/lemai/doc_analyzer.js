// Local Browser Document, Code & PDF Summarizer + Passage Retriever for LemAI.
// Produces faithful extractive + structural summaries of uploaded files/code/PDFs
// and retrieves exact matching excerpts for Q&A without overflowing small model context.

const STOP = new Set([
  "the","and","for","that","with","this","from","have","were","been","are","was","will","would",
  "could","should","about","into","over","after","before","between","under","above","their","there",
  "they","them","these","those","what","which","when","where","while","your","ours","hers","his",
  "its","not","but","can","all","any","more","most","other","some","such","only","also","than",
  "then","very","just","like","does","did","done","has","had","use","used","using","one","two",
  // Common German stopwords so German PDFs/study guides extract real topic keywords cleanly!
  "der","die","das","und","oder","für","mit","von","den","dem","des","ein","eine","einen","einem",
  "einer","ist","sind","war","werden","wird","kann","können","ich","wir","sie","auf","aus","bei",
  "nach","über","unter","nicht","auch","aber","noch","wie","wenn","dass","zum","zur","als","sich",
]);

const EXT_LANG = {
  js: "JavaScript", mjs: "JavaScript", ts: "TypeScript", jsx: "React JSX", tsx: "React TSX",
  vue: "Vue SFC", py: "Python", html: "HTML", css: "CSS", scss: "SCSS", json: "JSON",
  md: "Markdown", c: "C", cpp: "C++", h: "C/C++ Header", java: "Java", cs: "C#",
  go: "Go", rs: "Rust", rb: "Ruby", php: "PHP", sql: "SQL", sh: "Shell Script",
  yaml: "YAML", yml: "YAML", xml: "XML", csv: "CSV",
};

function tokenize(text) {
  return (String(text || "").toLowerCase().match(/\p{L}[\p{L}\p{N}'-]{2,}/gu) || [])
    .filter((w) => !STOP.has(w));
}

export function isSummaryRequest(prompt, hasAttachments) {
  if (!hasAttachments) return false;
  const q = String(prompt || "").trim().toLowerCase();
  if (!q) return true;
  return /\b(summari[sz]e|summary|tl;?dr|key\s+points?|main\s+points?|takeaways?|overview|explain\s+(?:this|the\s+(?:file|code|pdf|doc|document|attached))|what\s+(?:is|does)\s+(?:this|the\s+(?:file|code|pdf|doc))|break\s+(?:this|it)\s+down|analyze\s+(?:this|the\s+(?:attached|file|code|pdf))|review\s+(?:this|the\s+(?:file|code|pdf)))\b/i.test(q);
}

function summarizeCodeFile(att) {
  const src = String(att.content || "");
  const lines = src.split(/\r?\n/);
  const ext = (att.name.split(".").pop() || "").toLowerCase();
  const lang = EXT_LANG[ext] || "Code";

  // Extract imports
  const imports = [];
  for (const ln of lines) {
    const t = ln.trim();
    const mJs = t.match(/^import\s+.+?\s+from\s+['"]([^'"]+)['"]/);
    const mPy = t.match(/^(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.,\s]+))/);
    if (mJs) imports.push(mJs[1]);
    else if (mPy) imports.push((mPy[1] || mPy[2]).trim());
  }

  // Extract functions, classes, exports, Vue/HTML headings
  const symbols = [];
  const symPatterns = [
    /(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/g,
    /(?:export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/g,
    /def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g,
    /(?:export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/g,
  ];
  for (const re of symPatterns) {
    let m;
    while ((m = re.exec(src)) !== null) {
      if (!symbols.includes(m[1])) symbols.push(m[1]);
    }
  }

  const todos = lines.filter((l) => /\b(TODO|FIXME|BUG|HACK)\b/i.test(l)).slice(0, 3);
  const nonEmpty = lines.filter((l) => l.trim().length > 0).length;

  const out = [];
  out.push(`### Code Summary: ${att.name} (${lang})`);
  out.push(`- **Size:** ${lines.length} lines (${nonEmpty} non-empty, ${att.sizeLabel})`);
  if (imports.length) {
    out.push(`- **Dependencies / Imports (${imports.length}):** ${imports.slice(0, 8).join(", ")}${imports.length > 8 ? ", ..." : ""}`);
  }
  if (symbols.length) {
    out.push(`- **Key Functions / Classes (${symbols.length}):** ${symbols.slice(0, 12).map((s) => `\`${s}\``).join(", ")}${symbols.length > 12 ? ", ..." : ""}`);
  }
  if (todos.length) {
    out.push(`- **Notes / TODOs:** ${todos.map((t) => t.trim().slice(0, 90)).join(" | ")}`);
  }

  // Brief structural preview of what the code does
  const hasDom = /document\.|window\.|<template>|createElement|addEventListener/i.test(src);
  const hasApi = /fetch\s*\(|axios|express|app\.get|app\.post|async\s+function/i.test(src);
  const hasMl = /torch|tensor|numpy|model|train|predict/i.test(src);
  const traits = [];
  if (hasDom) traits.push("UI / DOM interaction");
  if (hasApi) traits.push("async / network or API logic");
  if (hasMl) traits.push("data / ML computation");
  if (traits.length) {
    out.push(`- **Detected Purpose:** Handles ${traits.join(", ")}.`);
  }
  return out.join("\n");
}

function summarizeTextOrPdf(att) {
  const raw = String(att.content || "").trim();
  if (!raw || raw.startsWith("(Could not extract selectable text")) {
    return `### ${att.name}\nI couldn't extract selectable text from this file (it may be empty or a scanned image PDF). Try a text-based PDF, Markdown, or text file!`;
  }

  // JSON pretty structural summary
  if (/\.json$/i.test(att.name)) {
    try {
      const parsed = JSON.parse(raw);
      const isArr = Array.isArray(parsed);
      const keys = isArr ? (parsed[0] && typeof parsed[0] === "object" ? Object.keys(parsed[0]) : []) : Object.keys(parsed);
      return [
        `### JSON Summary: ${att.name}`,
        `- **Structure:** ${isArr ? `Array of ${parsed.length} items` : `Object with ${keys.length} top-level keys`}`,
        keys.length ? `- **Fields:** ${keys.slice(0, 14).join(", ")}${keys.length > 14 ? ", ..." : ""}` : "",
      ].filter(Boolean).join("\n");
    } catch { /* fall through to text summarizer */ }
  }

  // CSV structural summary
  if (/\.csv$/i.test(att.name)) {
    const rows = raw.split(/\r?\n/).filter((r) => r.trim());
    const cols = (rows[0] || "").split(",").map((c) => c.trim());
    return [
      `### CSV Summary: ${att.name}`,
      `- **Rows:** ${Math.max(0, rows.length - 1)} data rows • **Columns (${cols.length}):** ${cols.slice(0, 12).join(", ")}`,
      rows[1] ? `- **Sample Row:** ${rows[1].slice(0, 160)}` : "",
    ].filter(Boolean).join("\n");
  }

  const words = raw.split(/\s+/).filter(Boolean);
  const rawLines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/^\[Page \d+\]$/, "").trim())
    .filter((l) => l.length >= 14 && l.length <= 360);

  const cleanFlat = raw.replace(/\[Page \d+\]/g, " ").replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
  const proseSents = cleanFlat
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25 && s.length <= 420);

  // If the PDF is a structured checklist / study guide / table (lots of short lines, few periods),
  // summarize directly from the structured lines so nothing gets smashed into one giant run-on sentence!
  const sentences = (proseSents.length >= 3 && proseSents.every((s) => s.length < 360))
    ? proseSents
    : (rawLines.length >= 3 ? rawLines : (proseSents.length ? proseSents : [cleanFlat.slice(0, 340)]));

  // Word frequency table (TF)
  const freq = new Map();
  for (const w of tokenize(cleanFlat)) {
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  const topTerms = [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 7)
    .map(([w]) => w);

  // Score sentences by keyword density + position + non-redundancy
  const scored = sentences.map((sent, idx) => {
    const toks = tokenize(sent);
    if (!toks.length) return { idx, sent, score: 0 };
    let sum = 0;
    for (const t of toks) sum += (freq.get(t) || 0);
    let score = sum / Math.sqrt(toks.length);
    if (idx === 0) score *= 1.35; // opening thesis boost
    else if (idx === sentences.length - 1) score *= 1.12; // conclusion boost
    return { idx, sent, score, toks: new Set(toks) };
  });

  scored.sort((a, b) => b.score - a.score);

  // Pick up to 5 diverse high-signal sentences preserving original document order
  const picked = [];
  for (const cand of scored) {
    if (picked.length >= 5) break;
    const tooSimilar = picked.some((p) => {
      let overlap = 0;
      for (const t of cand.toks) if (p.toks.has(t)) overlap++;
      return overlap / Math.max(1, Math.min(cand.toks.size, p.toks.size)) > 0.65;
    });
    if (!tooSimilar) picked.push(cand);
  }
  picked.sort((a, b) => a.idx - b.idx);

  const overview = picked.length
    ? picked.slice(0, 2).map((p) => p.sent).join(" ")
    : cleanFlat.slice(0, 320);

  const bullets = picked.slice(2).map((p) => `- ${p.sent}`);

  const lines = [
    `### Summary of ${att.name} (${words.length} words • ${att.badge})`,
    "",
    overview,
  ];
  if (bullets.length) {
    lines.push("", "**Key Points:**", ...bullets);
  }
  if (topTerms.length) {
    lines.push("", `**Main Topics:** ${topTerms.join(", ")}`);
  }
  return lines.join("\n");
}

export function summarizeAttachments(attachments) {
  const parts = attachments.map((att) => {
    if (att.badge === "CODE") return summarizeCodeFile(att);
    return summarizeTextOrPdf(att);
  });
  return parts.join("\n\n");
}

export function findRelevantDocPassages(attachments, question, maxChars = 650) {
  const qToks = new Set(tokenize(question));
  const chunks = [];

  for (const att of attachments) {
    const raw = String(att.content || "").trim();
    if (!raw) continue;
    const paras = raw.split(/\n{2,}|(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.trim()).filter((s) => s.length >= 20);
    for (let i = 0; i < paras.length; i++) {
      const p = paras[i];
      const pToks = tokenize(p);
      let hits = 0;
      for (const t of pToks) if (qToks.has(t)) hits++;
      chunks.push({ name: att.name, text: p, score: hits + (i === 0 ? 0.3 : 0) });
    }
  }
  chunks.sort((a, b) => b.score - a.score);
  let out = "";
  for (const c of chunks.slice(0, 4)) {
    const piece = `[${c.name}] ${c.text.replace(/\s+/g, " ")}`;
    if (out.length + piece.length + 2 <= maxChars) {
      out += (out ? " " : "") + piece;
    } else if (!out) {
      out = piece.slice(0, maxChars);
      break;
    }
  }
  return out;
}
