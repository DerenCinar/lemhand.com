// Browser-side file, code, and real PDF.js text extractor for LemAI '+' upload menu.
// Works 100% locally in the browser with zero external uploads.
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

if (pdfjsLib?.GlobalWorkerOptions && pdfWorkerUrl) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

function reconstructPageLines(items) {
  const lines = [];
  let currentLine = [];
  let lastY = null;

  for (const item of items || []) {
    const str = typeof item?.str === "string" ? item.str : "";
    if (!str && !item?.hasEOL) continue;
    const y = Array.isArray(item?.transform) ? Math.round(item.transform[5]) : lastY;

    if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
      const joined = currentLine.join(" ").replace(/\s+/g, " ").trim();
      if (joined) lines.push(joined);
      currentLine = [];
    }
    if (str.trim()) currentLine.push(str.trim());
    if (item?.hasEOL) {
      const joined = currentLine.join(" ").replace(/\s+/g, " ").trim();
      if (joined) lines.push(joined);
      currentLine = [];
    }
    lastY = y;
  }

  const tail = currentLine.join(" ").replace(/\s+/g, " ").trim();
  if (tail) lines.push(tail);
  return lines.join("\n");
}

async function extractWithPdfJs(arrayBuffer) {
  const data = new Uint8Array(arrayBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    isEvalSupported: false,
  });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages || 0;
  const pageCap = Math.min(totalPages, 60);
  const pages = [];

  for (let p = 1; p <= pageCap; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const pageText = reconstructPageLines(tc.items);
    if (pageText) {
      pages.push(totalPages > 1 ? `[Page ${p}]\n${pageText}` : pageText);
    }
  }
  await pdf.destroy?.();
  return {
    text: pages.join("\n\n").trim(),
    pageCount: totalPages || pageCap || (pages.length ? 1 : 0),
    truncatedPages: totalPages > pageCap,
  };
}

// Lightweight fallback if PDF.js worker ever fails to boot in a restricted environment
function decodePdfLiteral(s) {
  return s
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\([()\\])/g, "$1")
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function extractTextFromPdfStream(str) {
  const out = [];
  const blocks = str.match(/BT[\s\S]*?ET/g) || [str];
  for (const blk of blocks) {
    const tjRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
    let m;
    while ((m = tjRe.exec(blk)) !== null) out.push(decodePdfLiteral(m[1]));
    const arrRe = /\[([\s\S]*?)\]\s*TJ/g;
    while ((m = arrRe.exec(blk)) !== null) {
      const parts = [];
      const litRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
      let lm;
      while ((lm = litRe.exec(m[1])) !== null) parts.push(decodePdfLiteral(lm[1]));
      if (parts.length) out.push(parts.join(""));
    }
  }
  return out.join(" ").replace(/\s+/g, " ").trim();
}

export async function extractPdfTextWithMeta(arrayBuffer) {
  // 1. Primary: Real Mozilla PDF.js extraction (handles CIDFonts, ToUnicode CMaps, Unicode/German umlauts, Word/LaTeX/Google Docs PDFs)
  try {
    const res = await extractWithPdfJs(arrayBuffer);
    if (res.text && res.text.length >= 4) {
      return res;
    }
  } catch {
    // Try no-worker fallback inside PDF.js if worker failed to load
    try {
      const data = new Uint8Array(arrayBuffer.slice(0));
      const pdf = await pdfjsLib.getDocument({ data, disableWorker: true, isEvalSupported: false }).promise;
      const totalPages = pdf.numPages || 0;
      const pageCap = Math.min(totalPages, 60);
      const pages = [];
      for (let p = 1; p <= pageCap; p++) {
        const page = await pdf.getPage(p);
        const tc = await page.getTextContent();
        const pageText = reconstructPageLines(tc.items);
        if (pageText) {
          pages.push(totalPages > 1 ? `[Page ${p}]\n${pageText}` : pageText);
        }
      }
      await pdf.destroy?.();
      const combined = pages.join("\n\n").trim();
      if (combined.length >= 4) {
        return { text: combined, pageCount: totalPages || pageCap || 1, truncatedPages: totalPages > pageCap };
      }
    } catch { /* fall through to regex fallback */ }
  }

  // 2. Fallback: raw stream text operator scan
  try {
    const raw = new TextDecoder("latin1").decode(arrayBuffer);
    const direct = extractTextFromPdfStream(raw);
    if (direct.length > 10) return { text: direct, pageCount: 1, truncatedPages: false };
  } catch { /* ignore */ }

  return {
    text: "(Could not extract selectable text from this PDF — it appears to be a scanned image PDF without embedded text.)",
    pageCount: 0,
    truncatedPages: false,
  };
}

export async function extractPdfText(arrayBuffer) {
  const res = await extractPdfTextWithMeta(arrayBuffer);
  return res.text;
}

export async function readUploadedFile(file, kind = "file") {
  const name = file.name || "attachment";
  const size = file.size || 0;
  const isPdf = kind === "pdf" || /\.pdf$/i.test(name) || file.type === "application/pdf";
  const isImage = /^image\//i.test(file.type || "");

  let content = "";
  let pageCount = 1;
  let truncatedPages = false;
  let badge = kind === "code" ? "CODE" : (isPdf ? "PDF" : "FILE");

  if (isPdf) {
    const ab = await file.arrayBuffer();
    const res = await extractPdfTextWithMeta(ab);
    content = res.text;
    pageCount = res.pageCount || (content.match(/\[Page \d+\]/g)?.length || 1);
    truncatedPages = Boolean(res.truncatedPages);
  } else if (isImage) {
    badge = "IMG";
    content = `[Attached image: ${name} (${(size / 1024).toFixed(1)} KB)]`;
  } else {
    content = await file.text();
  }

  const maxChars = 60000;
  const truncated = truncatedPages || content.length > maxChars;
  const cleanText = content.length > maxChars ? content.slice(0, maxChars) + "\n...[truncated]" : content;

  return {
    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    size,
    sizeLabel: size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`,
    badge,
    content: cleanText,
    pageCount,
    truncated,
  };
}
