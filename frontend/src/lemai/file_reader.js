// Browser-side file, code, and PDF text extractor for LemAI '+' upload menu.
// Works 100% locally in the browser with zero external uploads.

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
  // Match BT ... ET text blocks
  const blocks = str.match(/BT[\s\S]*?ET/g) || [str];
  for (const blk of blocks) {
    // Tj operator: (text) Tj
    const tjRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
    let m;
    while ((m = tjRe.exec(blk)) !== null) {
      out.push(decodePdfLiteral(m[1]));
    }
    // TJ array operator: [(text) -10 (more)] TJ
    const arrRe = /\[([\s\S]*?)\]\s*TJ/g;
    while ((m = arrRe.exec(blk)) !== null) {
      const inner = m[1];
      const parts = [];
      const litRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
      let lm;
      while ((lm = litRe.exec(inner)) !== null) {
        parts.push(decodePdfLiteral(lm[1]));
      }
      if (parts.length) out.push(parts.join(""));
    }
  }
  return out.join(" ").replace(/\s+/g, " ").trim();
}

async function inflateBytes(bytes) {
  if (typeof DecompressionStream === "undefined") return null;
  for (const fmt of ["deflate", "deflate-raw"]) {
    try {
      const ds = new DecompressionStream(fmt);
      const writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return new TextDecoder("latin1").decode(buf);
    } catch { /* try next format */ }
  }
  return null;
}

export async function extractPdfText(arrayBuffer) {
  const raw = new TextDecoder("latin1").decode(arrayBuffer);
  const chunks = [];

  // 1. Check uncompressed streams & direct text operators
  const direct = extractTextFromPdfStream(raw);
  if (direct.length > 10) chunks.push(direct);

  // 2. Decompress /FlateDecode streams via native Web Streams API
  const bytes = new Uint8Array(arrayBuffer);
  let pos = 0;
  let inflatedCount = 0;
  while (pos < raw.length && inflatedCount < 40) {
    const sIdx = raw.indexOf("stream", pos);
    if (sIdx < 0) break;
    let dataStart = sIdx + 6;
    if (raw[dataStart] === "\r" && raw[dataStart + 1] === "\n") dataStart += 2;
    else if (raw[dataStart] === "\n" || raw[dataStart] === "\r") dataStart += 1;
    const eIdx = raw.indexOf("endstream", dataStart);
    if (eIdx < 0) break;
    pos = eIdx + 9;

    // Trim trailing newline before endstream
    let dataEnd = eIdx;
    while (dataEnd > dataStart && (bytes[dataEnd - 1] === 10 || bytes[dataEnd - 1] === 13)) dataEnd--;
    if (dataEnd - dataStart > 8 && dataEnd - dataStart < 2_000_000) {
      const slice = bytes.slice(dataStart, dataEnd);
      const inflated = await inflateBytes(slice);
      if (inflated) {
        inflatedCount++;
        const txt = extractTextFromPdfStream(inflated);
        if (txt.length > 2) chunks.push(txt);
      }
    }
  }

  const combined = chunks.join("\n").replace(/\s{2,}/g, " ").trim();
  if (combined.length > 0) return combined;
  return "(Could not extract selectable text from this PDF — it may be a scanned image PDF.)";
}

export async function readUploadedFile(file, kind = "file") {
  const name = file.name || "attachment";
  const size = file.size || 0;
  const isPdf = kind === "pdf" || /\.pdf$/i.test(name) || file.type === "application/pdf";
  const isImage = /^image\//i.test(file.type || "");

  let content = "";
  let badge = kind === "code" ? "CODE" : (isPdf ? "PDF" : "FILE");

  if (isPdf) {
    const ab = await file.arrayBuffer();
    content = await extractPdfText(ab);
  } else if (isImage) {
    badge = "IMG";
    content = `[Attached image: ${name} (${(size / 1024).toFixed(1)} KB)]`;
  } else {
    content = await file.text();
  }

  const maxChars = 6000;
  const truncated = content.length > maxChars;
  const cleanText = truncated ? content.slice(0, maxChars) + "\n...[truncated]" : content;

  return {
    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    size,
    sizeLabel: size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`,
    badge,
    content: cleanText,
  };
}
