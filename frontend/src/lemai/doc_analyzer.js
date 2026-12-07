// Local Browser Document, Code & PDF Summarizer + Full-Document Q&A + PDF-to-Slides Builder for LemAI.
// Reads the entire extracted text across all pages, answers strictly from document content,
// and builds slide decks directly from uploaded PDFs/docs without overflowing small model context.

const STOP = new Set([
  "the","and","for","that","with","this","from","have","were","been","are","was","will","would",
  "could","should","about","into","over","after","before","between","under","above","their","there",
  "they","them","these","those","what","which","when","where","while","your","ours","hers","his",
  "its","not","but","can","all","any","more","most","other","some","such","only","also","than",
  "then","very","just","like","does","did","done","has","had","use","used","using","one","two",
  "explain","topic","topics","pdf","file","document","doc","page","pages","how","works","work","say","says",
  // Common German stopwords & rubric boilerplate so German PDFs/Erwartungshorizonte extract real topics cleanly
  "der","die","das","und","oder","für","mit","von","den","dem","des","ein","eine","einen","einem",
  "einer","eines","ist","sind","war","werden","wird","kann","können","ich","wir","sie","auf","aus","bei",
  "nach","über","unter","nicht","auch","aber","noch","wie","wenn","dass","zum","zur","als","sich",
  "sowie","dabei","bzw","beim","vom","diese","dieser","dieses","diesen","diesem","thema","themen",
  "erkläre","erklären","seite","seiten","datei","dokument","punkte","punkt","aufgabe","aufgaben",
  "klasse","name","datum","schüler","schülerin","schülerinnen",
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

function truncateBullet(raw, maxLen = 192) {
  const s = String(raw || "").replace(/\s+/g, " ").trim();
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen - 3);
  const lastBreak = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "), cut.lastIndexOf(", "), cut.lastIndexOf(" "));
  const cleanCut = lastBreak >= Math.floor(maxLen * 0.55) ? cut.slice(0, lastBreak) : cut;
  return cleanCut.replace(/[,;:\-\s]+$/, "") + "...";
}

export function isSummaryRequest(prompt, hasAttachments) {
  if (!hasAttachments) return false;
  const q = String(prompt || "").trim().toLowerCase();
  if (!q) return true;
  if (/\b(?:page|seite|p\.?|s\.?)\s*\d{1,2}\b/i.test(q) && !/\b(summari[sz]e|summary|overview|all\s+topics)\b/i.test(q)) {
    return false;
  }
  return (
    /\b(summari[sz]e|summary|tl;?dr|key\s+points?|main\s+points?|takeaways?|overview|break\s+(?:this|it)\s+down|analyze\s+(?:this|the\s+(?:attached|file|code|pdf|doc))|review\s+(?:this|the\s+(?:file|code|pdf|doc)))\b/i.test(q) ||
    /\b(explain|list|outline|describe|tell\s+me|what\s+are)\s+(?:all\s+)?(?:the\s+)?(?:topics?|themes?|contents?|points?|sections?|rubric|criteria|material|everything|this|it|that)\b[\s\S]*\b(pdf|file|doc(?:ument)?|attachment|guide|rubric|erwartungshorizont|text|this|it)\b/i.test(q) ||
    /\b(explain|summarize)\s+(?:this|the\s+(?:file|code|pdf|doc|document|attached|erwartungshorizont|rubric))\b/i.test(q) ||
    /\bwhat\s+(?:is|are|does|topics?\s+are)\s+(?:in\s+|covered\s+in\s+|inside\s+|from\s+)?(?:this|the|my)?\s*(?:file|code|pdf|doc|document|attachment|rubric|erwartungshorizont)\b/i.test(q) ||
    /\b(?:erkläre?|fasse?|gib)\s+(?:mir\s+)?(?:eine\s+zusammenfassung|die\s+themen|den\s+inhalt|alle\s+themen|das|dieses?\s*(?:pdf|dokument|datei)|.+zusammen)\b/i.test(q) ||
    /\b(?:zusammenfassung|was\s+steht\s+in\s+(?:dieser|dem|der)\s+(?:pdf|datei|dokument)|explica\s+(?:los\s+temas|este\s+pdf|el\s+documento)|resumen)\b/i.test(q)
  );
}

function summarizeCodeFile(att) {
  const src = String(att.content || "");
  const lines = src.split(/\r?\n/);
  const ext = (att.name.split(".").pop() || "").toLowerCase();
  const lang = EXT_LANG[ext] || "Code";

  const imports = [];
  for (const ln of lines) {
    const t = ln.trim();
    const mJs = t.match(/^import\s+.+?\s+from\s+['"]([^'"]+)['"]/);
    const mPy = t.match(/^(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.,\s]+))/);
    if (mJs) imports.push(mJs[1]);
    else if (mPy) imports.push((mPy[1] || mPy[2]).trim());
  }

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

function splitDocumentIntoPages(rawText) {
  const raw = String(rawText || "").replace(/\.\.\.\[truncated\]\s*$/, "").trim();
  if (!raw) return [];

  const pages = new Map();
  let currentPage = 1;
  const ensurePage = (p) => {
    if (!pages.has(p)) pages.set(p, []);
    return pages.get(p);
  };

  for (const rawLine of raw.split(/\r?\n/)) {
    // Handle both standalone "[Page N]" lines and inline "[Page N] ..." occurrences
    const parts = rawLine.split(/\[Page\s+(\d+)\]/i);
    if (parts.length === 1) {
      const cleaned = rawLine.trim();
      if (cleaned) ensurePage(currentPage).push(cleaned);
    } else {
      if (parts[0].trim()) ensurePage(currentPage).push(parts[0].trim());
      for (let i = 1; i < parts.length; i += 2) {
        const pNum = parseInt(parts[i], 10);
        if (Number.isFinite(pNum) && pNum >= 1) currentPage = pNum;
        const body = (parts[i + 1] || "").trim();
        if (body) ensurePage(currentPage).push(body);
      }
    }
  }

  return [...pages.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([page, lines]) => ({ page, lines }));
}

function parseHeadingCandidate(line) {
  const s = String(line || "").replace(/_{3,}/g, "").replace(/\s+/g, " ").trim();
  if (!s || s.length < 3) return null;

  // Markdown heading
  const mdM = s.match(/^#{1,4}\s+(.+)$/);
  if (mdM) return { heading: mdM[1].trim(), remainder: "" };

  // Inline rubric heading + criteria: e.g. "1. Inhalt (35 Punkte) Die Schülerin..."
  const ptsM = s.match(/^((?:\d+\.?|[IVX]+\.|[A-Z]\.)?\s*[^()\n]{2,60}?\(\s*\d+\s*(?:Punkte?|Pts?|Points?)\s*\))\s*[:\-]?\s*(.*)$/i);
  if (ptsM) {
    return { heading: ptsM[1].trim(), remainder: (ptsM[2] || "").trim() };
  }

  // Inline labeled metadata or section with colon: e.g. "Aufgabenart: ..." or "Key Concepts:"
  const colonM = s.match(/^([A-ZÄÖÜ0-9][A-Za-zÄÖÜäöüß0-9\s/&-]{2,48}):\s*(.*)$/);
  if (colonM && !/^https?$/i.test(colonM[1])) {
    const label = colonM[1].trim();
    const rest = (colonM[2] || "").trim();
    if (!rest || rest.length > 35 || /^(Aufgabenart|Textgrundlage|Thema|Topic|Subject|Teil|Abschnitt|Inhalt|Darstellungsleistung|Bewertung|Kriterien)/i.test(label)) {
      return { heading: label, remainder: rest };
    }
  }

  // Short numbered heading without trailing punctuation
  const numM = s.match(/^(\d+(?:\.\d+)?\.?\s+[A-ZÄÖÜ][^\n.!?]{3,68})$/);
  if (numM && !/[•\-*]\s/.test(s)) {
    return { heading: numM[1].trim(), remainder: "" };
  }

  return null;
}

export function extractDocumentStructure(att) {
  const name = att?.name || "Document";
  const badge = att?.badge || "FILE";
  const raw = String(att?.content || "").replace(/\n?\.\.\.\[truncated\]\s*$/, "").trim();
  const pages = splitDocumentIntoPages(raw);
  const pageCount = Math.max(Number(att?.pageCount) || 0, pages.length || 0, raw ? 1 : 0);
  const words = raw.replace(/\[Page\s+\d+\]/gi, " ").trim().split(/\s+/).filter(Boolean);

  // Detect theme/subject from first ~40 lines across the opening pages
  let detectedTheme = "";
  const earlyLines = pages.flatMap((p) => p.lines).slice(0, 40);
  for (const ln of earlyLines) {
    const m = ln.match(/\b(?:Textgrundlage|Thema|Topic|Subject|Titel|Title|Course|Kurs|Module)\s*[:\-–]\s*(?:M\d[\-–]M\d\s+)?([^\n]{4,120})/i);
    if (m) {
      detectedTheme = m[1]
        .replace(/\b(?:Name|Datum|Klasse)\s*[:_].*$/i, "")
        .replace(/_{3,}/g, "")
        .trim();
      if (detectedTheme.length >= 4) break;
    }
  }
  if (!detectedTheme) {
    for (const ln of earlyLines) {
      const aM = ln.match(/\bAufgabenart\s*[:\-–]\s*([^\n]{6,110})/i);
      if (aM) {
        detectedTheme = aM[1].replace(/\bTextgrundlage\s*:.*$/i, "").trim();
        break;
      }
    }
  }
  if (!detectedTheme && earlyLines.length) {
    const firstSubstantive = earlyLines.find(
      (l) => l.length >= 6 && l.length <= 100 && !/^_{3,}$/.test(l) && !/^(Name|Datum)\s*:/i.test(l)
    );
    if (firstSubstantive) detectedTheme = firstSubstantive.replace(/_{3,}/g, "").trim();
  }

  // Build structured sections spanning all pages
  const sections = [];
  let activeSec = null;
  const openSection = (heading, page) => {
    const cleanH = String(heading || "Document Content").trim().slice(0, 80);
    if (activeSec && activeSec.heading.toLowerCase() === cleanH.toLowerCase()) {
      activeSec.endPage = page;
      return activeSec;
    }
    activeSec = { heading: cleanH, page, endPage: page, items: [] };
    sections.push(activeSec);
    return activeSec;
  };

  for (const pg of pages) {
    for (const rawLn of pg.lines) {
      const cleaned = rawLn.replace(/_{4,}/g, " ").replace(/\s+/g, " ").trim();
      if (!cleaned || /^[-_=*]{3,}$/.test(cleaned)) continue;
      if (/^(Name|Datum|Date)\s*:\s*$/i.test(cleaned)) continue;

      const isBulletLine = /^[•\-*–◦▪‣]\s+/.test(cleaned);
      if (!isBulletLine) {
        const parsedH = parseHeadingCandidate(cleaned);
        if (parsedH) {
          openSection(parsedH.heading, pg.page);
          if (parsedH.remainder) {
            activeSec.items.push({ page: pg.page, text: parsedH.remainder });
            activeSec.endPage = pg.page;
          }
          continue;
        }
      }

      const itemText = cleaned.replace(/^[•\-*–◦▪‣]+\s*/, "").trim();
      if (itemText.length < 4) continue;
      if (!activeSec) {
        openSection(pg.page > 1 ? `Page ${pg.page}` : "Overview", pg.page);
      }
      activeSec.items.push({ page: pg.page, text: itemText });
      activeSec.endPage = pg.page;
    }
  }

  // Term frequency across the full extracted text, retaining crisp display casing
  const freq = new Map();
  const canon = new Map();
  const cleanFlat = raw.replace(/\[Page\s+\d+\]/gi, " ").replace(/\s+/g, " ").trim();
  for (const m of cleanFlat.match(/\p{L}[\p{L}\p{N}'-]{2,}/gu) || []) {
    const low = m.toLowerCase();
    if (STOP.has(low)) continue;
    freq.set(low, (freq.get(low) || 0) + 1);
    if (!canon.has(low) || (/^[A-ZÄÖÜ]{2,}/.test(m) && !/^[A-ZÄÖÜ]{2,}/.test(canon.get(low)))) {
      canon.set(low, m);
    }
  }
  const topTerms = [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([w]) => canon.get(w) || w);

  return {
    name,
    badge,
    pageCount,
    wordCount: words.length,
    truncated: Boolean(att?.truncated),
    detectedTheme,
    topTerms,
    pages,
    sections,
  };
}

function summarizeTextOrPdf(att) {
  const raw = String(att?.content || "").trim();
  if (!raw || raw.startsWith("(Could not extract selectable text")) {
    return `### ${att?.name || "Document"}\nI couldn't extract selectable text from this file (it may be empty or a scanned image PDF). Try a text-based PDF, Markdown, or text file!`;
  }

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
    } catch { /* fall through */ }
  }

  if (/\.csv$/i.test(att.name)) {
    const rows = raw.split(/\r?\n/).filter((r) => r.trim());
    const cols = (rows[0] || "").split(",").map((c) => c.trim());
    return [
      `### CSV Summary: ${att.name}`,
      `- **Rows:** ${Math.max(0, rows.length - 1)} data rows • **Columns (${cols.length}):** ${cols.slice(0, 12).join(", ")}`,
      rows[1] ? `- **Sample Row:** ${rows[1].slice(0, 160)}` : "",
    ].filter(Boolean).join("\n");
  }

  const struct = extractDocumentStructure(att);
  const pageInfo = struct.pageCount > 1 ? `${struct.pageCount} pages • ` : "";
  const coverageNote = struct.truncated ? "first 60,000 chars read" : "full document read";
  const out = [
    `### Document Breakdown: ${struct.name} (${pageInfo}${struct.wordCount} words • ${coverageNote})`,
  ];
  if (struct.detectedTheme) {
    out.push(`- **Main Theme / Subject:** ${struct.detectedTheme}`);
  }

  const populated = struct.sections.filter((s) => s.items.length > 0);
  if (populated.length >= 2 || (populated.length === 1 && !/^(Overview|Page 1)$/i.test(populated[0].heading))) {
    // Guarantee all pages are represented even in long multi-page documents
    const chosen = [];
    const pickedIdx = new Set();
    const seenPages = new Set();
    for (let i = 0; i < populated.length && chosen.length < 10; i++) {
      if (!seenPages.has(populated[i].page)) {
        seenPages.add(populated[i].page);
        chosen.push(populated[i]);
        pickedIdx.add(i);
      }
    }
    for (let i = 0; i < populated.length && chosen.length < 10; i++) {
      if (!pickedIdx.has(i)) {
        chosen.push(populated[i]);
        pickedIdx.add(i);
      }
    }
    chosen.sort((a, b) => a.page - b.page || populated.indexOf(a) - populated.indexOf(b));

    for (const sec of chosen) {
      const pageTag = struct.pageCount > 1
        ? ` *(Page ${sec.endPage > sec.page ? `${sec.page}–${sec.endPage}` : sec.page})*`
        : "";
      out.push("", `**${sec.heading}**${pageTag}`);
      for (const item of sec.items.slice(0, 8)) {
        const pPrefix = struct.pageCount > 1 && item.page !== sec.page ? `[Page ${item.page}] ` : "";
        out.push(`- ${pPrefix}${item.text}`);
      }
      if (sec.items.length > 8) {
        out.push(`- *(+${sec.items.length - 8} more details under this section — ask me for more or about any specific item!)*`);
      }
    }
  } else {
    // Prose document without explicit headings: pick representative highlights spread across ALL pages
    const allSents = [];
    for (const pg of struct.pages) {
      const joined = pg.lines.join(" ").replace(/\s+/g, " ").trim();
      const sents = joined.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length >= 22);
      for (const s of (sents.length ? sents : pg.lines)) {
        allSents.push({ page: pg.page, text: s });
      }
    }

    const freq = new Map();
    for (const item of allSents) {
      for (const t of tokenize(item.text)) freq.set(t, (freq.get(t) || 0) + 1);
    }

    const scored = allSents.map((item, idx) => {
      const toks = tokenize(item.text);
      const sum = toks.reduce((acc, t) => acc + (freq.get(t) || 0), 0);
      return {
        ...item,
        idx,
        score: toks.length ? (sum / Math.sqrt(toks.length)) * (idx === 0 ? 1.3 : 1) : 0,
      };
    });

    const picked = [];
    const pickedPages = new Set();
    const sorted = [...scored].sort((a, b) => b.score - a.score);
    // Ensure at least 1 strong sentence from every page first
    for (const pg of struct.pages) {
      if (picked.length >= 8) break;
      const bestOnPage = sorted.find((c) => c.page === pg.page && !pickedPages.has(c.page));
      if (bestOnPage) {
        picked.push(bestOnPage);
        pickedPages.add(pg.page);
      }
    }
    const pickedIdxSet = new Set(picked.map((p) => p.idx));
    for (const cand of sorted) {
      if (picked.length >= 8) break;
      if (!pickedIdxSet.has(cand.idx)) {
        picked.push(cand);
        pickedIdxSet.add(cand.idx);
      }
    }
    picked.sort((a, b) => a.idx - b.idx);

    if (picked.length) {
      out.push("", "**Key Takeaways Across the Document:**");
      for (const p of picked) {
        out.push(`- ${struct.pageCount > 1 ? `[Page ${p.page}] ` : ""}${p.text}`);
      }
    }
  }

  if (struct.topTerms.length) {
    out.push("", `**Key Terms:** ${struct.topTerms.join(", ")}`);
  }
  return out.join("\n");
}

export function summarizeAttachments(attachments) {
  const parts = (attachments || []).map((att) => {
    if (att.badge === "CODE") return summarizeCodeFile(att);
    return summarizeTextOrPdf(att);
  });
  return parts.join("\n\n");
}

function scoreTokenOverlap(queryToks, candidateText) {
  if (!queryToks.length) return 0;
  const low = String(candidateText || "").toLowerCase();
  const candToks = tokenize(low);
  let score = 0;
  for (const qt of queryToks) {
    if (candToks.includes(qt)) {
      score += 2.0;
    } else if (qt.length >= 5 && low.includes(qt)) {
      score += 1.4;
    } else if (qt.length >= 6 && candToks.some((ct) => ct.startsWith(qt.slice(0, 5)) || qt.startsWith(ct.slice(0, 5)))) {
      score += 0.9;
    }
  }
  return score;
}

export function answerQuestionFromAttachments(attachments, question) {
  const docs = (attachments || []).filter(Boolean);
  if (!docs.length) return "";

  if (isSummaryRequest(question, true)) {
    return summarizeAttachments(docs);
  }

  const q = String(question || "").trim();
  // 1. Explicit page request: "What is on page 2?" / "Erkläre Seite 3"
  const pageM = q.match(/\b(?:page|seite|p\.?|s\.?)\s*(\d{1,2})\b/i);
  if (pageM) {
    const targetPage = parseInt(pageM[1], 10);
    const out = [];
    for (const att of docs) {
      if (att.badge === "CODE") continue;
      const struct = extractDocumentStructure(att);
      const pgObj = struct.pages.find((p) => p.page === targetPage);
      if (pgObj && pgObj.lines.length) {
        out.push(`### ${att.name} — Page ${targetPage} (of ${struct.pageCount})`);
        for (const ln of pgObj.lines.slice(0, 18)) {
          out.push(`- ${ln.replace(/^[•\-*–◦▪‣]+\s*/, "")}`);
        }
        if (pgObj.lines.length > 18) {
          out.push(`- *(+${pgObj.lines.length - 18} additional lines on page ${targetPage})*`);
        }
      } else {
        out.push(`### ${att.name}\nPage ${targetPage} was not found — this document has ${struct.pageCount} page(s).`);
      }
    }
    if (out.length) return out.join("\n");
  }

  // 2. Full-document keyword & German/English compound search across ALL pages and sections
  const qToks = tokenize(q);
  if (!qToks.length) return summarizeAttachments(docs);

  const scoredItems = [];
  const docStructs = docs.map((att) => ({ att, struct: att.badge === "CODE" ? null : extractDocumentStructure(att) }));

  for (const { att, struct } of docStructs) {
    if (!struct) {
      const lines = String(att.content || "").split(/\r?\n/).filter((l) => l.trim());
      for (let i = 0; i < lines.length; i++) {
        const s = scoreTokenOverlap(qToks, lines[i]);
        if (s > 0) scoredItems.push({ docName: att.name, page: 1, heading: `Line ${i + 1}`, text: lines[i].trim(), score: s });
      }
      continue;
    }

    for (const sec of struct.sections) {
      const headingScore = scoreTokenOverlap(qToks, sec.heading);
      if (headingScore > 0 && sec.items.length) {
        for (const item of sec.items.slice(0, 4)) {
          const itemScore = scoreTokenOverlap(qToks, item.text);
          scoredItems.push({
            docName: att.name,
            page: item.page,
            heading: sec.heading,
            text: item.text,
            score: headingScore * 1.25 + itemScore,
          });
        }
      }
      for (const item of sec.items) {
        const s = scoreTokenOverlap(qToks, item.text);
        if (s > 0) {
          scoredItems.push({
            docName: att.name,
            page: item.page,
            heading: sec.heading,
            text: item.text,
            score: s + headingScore * 0.4,
          });
        }
      }
    }
  }

  scoredItems.sort((a, b) => b.score - a.score);
  const deduped = [];
  const seenText = new Set();
  for (const item of scoredItems) {
    const key = `${item.docName}|${item.text.slice(0, 70).toLowerCase()}`;
    if (seenText.has(key)) continue;
    seenText.add(key);
    deduped.push(item);
    if (deduped.length >= 8) break;
  }

  const primary = docStructs[0];
  if (!deduped.length) {
    if (!primary.struct) return summarizeAttachments(docs);
    const st = primary.struct;
    const pageInfo = st.pageCount > 1 ? `${st.pageCount} pages, ` : "";
    const outline = st.sections
      .filter((s) => s.items.length > 0)
      .slice(0, 8)
      .map((s) => `- **${s.heading}** *(Page ${s.page})*`)
      .join("\n");
    return [
      `I searched the full document **${st.name}** (${pageInfo}${st.wordCount} words) and didn't find an exact match for "${q}".`,
      st.detectedTheme ? `\n**Main Theme:** ${st.detectedTheme}` : "",
      outline ? `\n**Topics covered in ${st.name}:**\n${outline}` : "",
      st.topTerms.length ? `\n**Key Terms:** ${st.topTerms.join(", ")}` : "",
    ].filter(Boolean).join("\n");
  }

  // Group matched facts cleanly by heading while preserving [Page N] references
  const grouped = new Map();
  for (const hit of deduped) {
    const groupKey = docs.length > 1 ? `${hit.docName} — ${hit.heading}` : hit.heading;
    if (!grouped.has(groupKey)) grouped.set(groupKey, []);
    grouped.get(groupKey).push(hit);
  }

  const st = primary.struct;
  const scopeLabel = st
    ? `${st.pageCount > 1 ? `${st.pageCount} pages • ` : ""}${st.wordCount} words searched`
    : "full file searched";
  const lines = [`### From ${docs.map((d) => d.name).join(", ")} (${scopeLabel})`];
  for (const [heading, hits] of grouped.entries()) {
    lines.push("", `**${heading}**`);
    for (const h of hits) {
      lines.push(`- [Page ${h.page}] ${h.text}`);
    }
  }
  return lines.join("\n");
}

export function buildSlidesFromAttachments(attachments, requestedTitle = "", requestedCount = 0) {
  const docs = (attachments || []).filter((d) => d && d.badge !== "CODE" && d.content);
  if (!docs.length) return null;

  const primary = docs[0];
  const struct = extractDocumentStructure(primary);
  const fallbackBase = primary.name.replace(/\.[^.]+$/, "");
  const deckTitle = String(requestedTitle || struct.detectedTheme || fallbackBase || "Presentation")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 72);
  const subtitle = `Based on ${primary.name} (${struct.pageCount > 1 ? `${struct.pageCount} pages • ` : ""}${struct.wordCount} words)`;
  const maxContentSlides = requestedCount > 0 ? Math.max(3, Math.min(10, requestedCount - 1)) : 6;

  const slides = [];
  const overviewBullets = [];
  if (struct.detectedTheme) overviewBullets.push(`Subject / Focus: ${truncateBullet(struct.detectedTheme, 175)}`);
  overviewBullets.push(`Source Document: ${primary.name} (${struct.pageCount} page(s), ${struct.wordCount} words)`);
  if (struct.topTerms.length) overviewBullets.push(`Key Concepts Covered: ${struct.topTerms.slice(0, 7).join(", ")}`);

  const populated = struct.sections.filter((s) => s.items.length > 0);
  const metadataBullets = [];
  const slideSections = [];
  for (const s of populated) {
    const cleanItems = s.items.filter(
      (it) => !/^(?:die\s+schülerin\/der\s+schüler(?:\.{3})?|students?\s+(?:will|should)\.{0,3})$/i.test(it.text.trim())
    );
    if (!cleanItems.length) continue;
    // Fold 1-item header/metadata lines cleanly into Overview instead of wasting a whole slide
    if (cleanItems.length === 1 && cleanItems[0].text.length < 110 && (/^(?:Overview|Aufgabenart|Textgrundlage|Thema|Topic|Subject)$/i.test(s.heading) || cleanItems[0].text.toLowerCase().includes((struct.detectedTheme || '').toLowerCase()))) {
      metadataBullets.push(`${s.heading}: ${cleanItems[0].text}`);
      continue;
    }
    slideSections.push({ ...s, items: cleanItems });
  }

  for (const m of metadataBullets.slice(0, 2)) {
    if (overviewBullets.length < 4 && !overviewBullets.some((b) => b.includes(m.split(':')[1]?.trim() || m))) {
      overviewBullets.push(truncateBullet(m, 175));
    }
  }
  if (slideSections.length) {
    const sectionList = slideSections.slice(0, 5).map((s) => s.heading).join(" • ");
    if (sectionList && overviewBullets.length < 4) overviewBullets.push(`Main Sections: ${truncateBullet(sectionList, 165)}`);
  }
  slides.push({
    title: `${deckTitle.slice(0, 42)}: Overview`,
    bullets: overviewBullets.slice(0, 4),
  });

  if (slideSections.length >= 1) {
    for (const sec of slideSections) {
      if (slides.length >= maxContentSlides) break;
      const chunks = [];
      for (let i = 0; i < sec.items.length; i += 4) {
        chunks.push(sec.items.slice(i, i + 4));
      }
      chunks.forEach((chunk, cIdx) => {
        if (slides.length >= maxContentSlides) return;
        const bullets = chunk
          .map((it) => truncateBullet(it.text, 192))
          .filter((b) => b.length >= 6);
        if (!bullets.length) return;
        const firstP = chunk[0].page;
        const lastP = chunk[chunk.length - 1].page;
        const pgLabel = struct.pageCount > 1
          ? (lastP > firstP ? ` (P.${firstP}–${lastP})` : ` (P.${firstP})`)
          : "";
        const partLabel = chunks.length > 1 ? ` (${cIdx + 1}/${chunks.length})` : "";
        slides.push({
          title: `${sec.heading.slice(0, 46)}${partLabel}${pgLabel}`.slice(0, 62),
          bullets,
        });
      });
    }
  } else {
    // Unstructured prose PDF: create one factual slide per page or chunk across all pages
    for (const pg of struct.pages) {
      if (slides.length >= maxContentSlides) break;
      const sents = pg.lines.join(" ").split(/(?<=[.!?])\s+/).map((s) => truncateBullet(s, 192)).filter((s) => s.length >= 16);
      const bullets = (sents.length ? sents : pg.lines.map((l) => truncateBullet(l, 192))).slice(0, 4);
      if (bullets.length) {
        slides.push({
          title: struct.pageCount > 1 ? `Page ${pg.page} — Key Points` : `Key Points ${slides.length}`,
          bullets,
        });
      }
    }
  }

  const mdParts = [`# ${deckTitle}`];
  for (const sl of slides) {
    mdParts.push(`## ${sl.title}\n${sl.bullets.map((b) => `- ${b}`).join("\n")}`);
  }

  return {
    deckTitle,
    subtitle,
    slides: slides.slice(0, 10),
    markdown: mdParts.join("\n\n"),
    sourceTitle: primary.name,
    pageCount: struct.pageCount,
    wordCount: struct.wordCount,
  };
}

export function findRelevantDocPassages(attachments, question, maxChars = 1800) {
  const qToks = tokenize(question);
  const chunks = [];

  for (const att of attachments || []) {
    const raw = String(att.content || "").trim();
    if (!raw) continue;
    const paras = raw.split(/\n{2,}|(?<=[.!?])\s+(?=[A-ZÄÖÜ])/).map((s) => s.trim()).filter((s) => s.length >= 16);
    for (let i = 0; i < paras.length; i++) {
      const p = paras[i];
      const score = scoreTokenOverlap(qToks, p) + (i === 0 ? 0.3 : 0);
      chunks.push({ name: att.name, text: p, score });
    }
  }
  chunks.sort((a, b) => b.score - a.score);
  let out = "";
  for (const c of chunks.slice(0, 6)) {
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
