// mini-gpt v2 in the browser: BPE tokenizer + transformer forward pass in plain JavaScript.
// Mirrors bpe.py and model.py (RoPE, RMSNorm, SwiGLU, tied embeddings), so the
// numbers match the PyTorch model. Works in browsers and in Node (for tests).

// ---------------------------------------------------------------- tokenizer
// Supports both legacy ASCII BPE (type="bpe") and GPT-2 style Byte-Level UTF-8 BPE (type="byte_bpe")
const PATTERN_ASCII = /'(?:s|t|re|ve|m|ll|d)| ?[A-Za-z_]+| ?[0-9]{1,3}| ?[^\sA-Za-z0-9_]+|\s+(?!\S)|\s+/g;
const PATTERN_UTF8 = /'(?:s|t|re|ve|m|ll|d)| ?[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]+| ?[0-9]{1,3}| ?[^\sA-Za-z\u00C0-\u024F\u1E00-\u1EFF0-9]+|\s+(?!\S)|\s+/g;

function buildByteMaps() {
  const bs = [];
  for (let i = 33; i <= 126; i++) bs.push(i);
  for (let i = 161; i <= 172; i++) bs.push(i);
  for (let i = 174; i <= 255; i++) bs.push(i);
  const cs = bs.slice();
  let n = 0;
  for (let b = 0; b < 256; b++) {
    if (!bs.includes(b)) {
      bs.push(b);
      cs.push(256 + n);
      n++;
    }
  }
  const enc = new Array(256);
  const dec = new Map();
  for (let i = 0; i < 256; i++) {
    const ch = String.fromCharCode(cs[i]);
    enc[bs[i]] = ch;
    dec.set(ch, bs[i]);
  }
  return { enc, dec };
}
const { enc: BYTE_ENC, dec: BYTE_DEC } = buildByteMaps();
const UTF8_ENC = new TextEncoder();
const UTF8_DEC = new TextDecoder("utf-8", { fatal: false });

export class Tokenizer {
  constructor({ type, base_chars, merges }) {
    this.byteLevel = type === "byte_bpe" || (Array.isArray(base_chars) && base_chars.length === 256);
    this.vocab = [...base_chars, ...merges.map(([a, b]) => a + b)];
    this.stoi = new Map(this.vocab.map((t, i) => [t, i]));
    this.ranks = new Map(merges.map(([a, b], r) => [a + "\u0000" + b, r]));
    this.cache = new Map();
  }
  static normalize(text) {
    text = text.replace(/\r\n/g, "\n").replace(/\t/g, "    ");
    let out = "";
    for (const c of text) {
      const k = c.charCodeAt(0);
      out += c === "\n" || (k >= 32 && k < 127) ? c : "?";
    }
    return out;
  }
  static normalizeUtf8(text) {
    return String(text || "").replace(/\r\n/g, "\n").replace(/\t/g, "    ");
  }
  encodeChunk(chunk) {
    if (this.cache.has(chunk)) return this.cache.get(chunk);
    let toks = [...chunk];
    while (toks.length > 1) {
      let best = Infinity, at = -1;
      for (let k = 0; k < toks.length - 1; k++) {
        const r = this.ranks.get(toks[k] + "\u0000" + toks[k + 1]);
        if (r !== undefined && r < best) { best = r; at = k; }
      }
      if (at < 0) break;
      toks.splice(at, 2, toks[at] + toks[at + 1]);
    }
    const ids = toks.map((t) => this.stoi.get(t));
    if (this.cache.size < 100000) this.cache.set(chunk, ids);
    return ids;
  }
  encode(text) {
    if (this.byteLevel) {
      const chunks = Tokenizer.normalizeUtf8(text).match(PATTERN_UTF8) || [];
      const ids = [];
      for (const ch of chunks) {
        const bytes = UTF8_ENC.encode(ch);
        let mapped = "";
        for (let i = 0; i < bytes.length; i++) mapped += BYTE_ENC[bytes[i]];
        const cIds = this.encodeChunk(mapped);
        for (let i = 0; i < cIds.length; i++) ids.push(cIds[i]);
      }
      return ids;
    }
    return (Tokenizer.normalize(text).match(PATTERN_ASCII) || []).flatMap((c) => this.encodeChunk(c));
  }
  decode(ids) {
    const joined = ids.map((i) => this.vocab[i] ?? "").join("");
    if (!this.byteLevel) return joined;
    const out = new Uint8Array(joined.length);
    let n = 0;
    for (let i = 0; i < joined.length; i++) {
      const b = BYTE_DEC.get(joined[i]);
      if (b !== undefined) out[n++] = b;
    }
    return UTF8_DEC.decode(out.subarray(0, n));
  }
}

// ---------------------------------------------------------------- math helpers
function matvecFloat(W, x, rows, cols, out) {
  // out = W x, with W row-major (rows, cols) like nn.Linear.weight
  for (let r = 0; r < rows; r++) {
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
    const o = r * cols;
    let c = 0;
    for (; c + 3 < cols; c += 4) {
      s0 += W[o + c] * x[c]; s1 += W[o + c + 1] * x[c + 1];
      s2 += W[o + c + 2] * x[c + 2]; s3 += W[o + c + 3] * x[c + 3];
    }
    for (; c < cols; c++) s0 += W[o + c] * x[c];
    out[r] = s0 + s1 + s2 + s3;
  }
  return out;
}

function matvecQ4(tensor, x, out) {
  const { data, scale, rows, cols, groupSize } = tensor;
  const nGroups = cols / groupSize;
  const bytesPerGroup = groupSize >> 1;
  const bytesPerRow = cols >> 1;
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    const rowByteBase = r * bytesPerRow;
    const scaleBase = r * nGroups;
    for (let g = 0; g < nGroups; g++) {
      const bOff = rowByteBase + g * bytesPerGroup;
      let xOff = g * groupSize;
      let gSum = 0;
      for (let k = 0; k < bytesPerGroup; k++) {
        const b = data[bOff + k];
        gSum += ((b & 0x0f) - 8) * x[xOff] + ((b >> 4) - 8) * x[xOff + 1];
        xOff += 2;
      }
      acc += gSum * scale[scaleBase + g];
    }
    out[r] = acc;
  }
  return out;
}

function matvec(W, x, rows, cols, out) {
  if (W && W.dtype === "q4_0") {
    return matvecQ4(W, x, out);
  }
  return matvecFloat(W, x, rows, cols, out);
}

function copyEmbRow(te, tokenId, C, out) {
  if (te && te.dtype === "q4_0") {
    const { data, scale, groupSize } = te;
    const nGroups = C / groupSize;
    const bytesPerGroup = groupSize >> 1;
    const rowByteBase = tokenId * (C >> 1);
    const scaleBase = tokenId * nGroups;
    for (let g = 0; g < nGroups; g++) {
      const bOff = rowByteBase + g * bytesPerGroup;
      const s = scale[scaleBase + g];
      let xOff = g * groupSize;
      for (let k = 0; k < bytesPerGroup; k++) {
        const b = data[bOff + k];
        out[xOff] = ((b & 0x0f) - 8) * s;
        out[xOff + 1] = ((b >> 4) - 8) * s;
        xOff += 2;
      }
    }
    return;
  }
  const base = tokenId * C;
  for (let i = 0; i < C; i++) out[i] = te[base + i];
}
function rmsNorm(x, g, eps, out) {
  let ms = 0;
  for (let i = 0; i < x.length; i++) ms += x[i] * x[i];
  const inv = 1 / Math.sqrt(ms / x.length + eps);
  for (let i = 0; i < x.length; i++) out[i] = x[i] * inv * g[i];
  return out;
}
const silu = (x) => x / (1 + Math.exp(-x));

export function softmax(logits, temperature = 1) {
  let max = -Infinity;
  for (const v of logits) if (v > max) max = v;
  const p = new Float32Array(logits.length);
  if (max === -Infinity) return p;
  let sum = 0;
  for (let i = 0; i < logits.length; i++) { p[i] = Math.exp((logits[i] - max) / temperature); sum += p[i]; }
  for (let i = 0; i < p.length; i++) p[i] /= sum;
  return p;
}

// ---------------------------------------------------------------- weights + IndexedDB shard cache
const CACHE_DB_NAME = "lemhand_vault_cache_v1";
const CACHE_STORE = "shards";

function openCacheDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(CACHE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(CACHE_STORE)) db.createObjectStore(CACHE_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetShard(key) {
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CACHE_STORE, "readonly");
      const req = tx.objectStore(CACHE_STORE).get(key);
      req.onsuccess = () => resolve(req.result instanceof Uint8Array ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutShard(key, bytes) {
  const db = await openCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(CACHE_STORE, "readwrite");
    tx.objectStore(CACHE_STORE).put(bytes, key);
  } catch { /* ignore quota or private mode errors */ }
}

function loadWeights(meta, buffer) {
  const w = {};
  for (const [name, t] of Object.entries(meta.tensors)) {
    if (name.endsWith(".scale")) continue;
    const size = t.shape.reduce((a, b) => a * b, 1);
    if (t.dtype === "float32") {
      w[name] = new Float32Array(buffer.slice(t.offset, t.offset + size * 4));
    } else if (t.dtype === "int8") {            // per-row scale: w = q * scale[row]
      const q = new Int8Array(buffer, t.offset, size);
      const st = meta.tensors[t.scale];
      const scale = new Float32Array(buffer.slice(st.offset, st.offset + t.shape[0] * 4));
      const a = new Float32Array(size), cols = t.shape[1];
      for (let r = 0; r < t.shape[0]; r++) {
        const s = scale[r], o = r * cols;
        for (let c = 0; c < cols; c++) a[o + c] = q[o + c] * s;
      }
      w[name] = a;
    } else if (t.dtype === "q4_0") {            // compact group-32 4-bit weights (no Float32 expansion)
      const [rows, cols] = t.shape;
      const groupSize = t.group_size || 32;
      const byteLen = rows * (cols >> 1);
      const scaleLen = rows * (cols / groupSize);
      const st = meta.tensors[t.scale];
      w[name] = {
        dtype: "q4_0",
        rows,
        cols,
        groupSize,
        data: new Uint8Array(buffer.slice(t.offset, t.offset + byteLen)),
        scale: new Float32Array(buffer.slice(st.offset, st.offset + scaleLen * 4)),
      };
    } else throw new Error("unknown dtype " + t.dtype);
  }
  return w;
}

async function fetchWithProgress(url, onChunk, useCache = true) {
  if (useCache) {
    const cached = await idbGetShard(url);
    if (cached && cached.byteLength > 0) {
      if (onChunk) onChunk(cached.byteLength);
      return cached;
    }
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
  let out;
  if (!res.body || !onChunk) {
    const ab = await res.arrayBuffer();
    if (onChunk) onChunk(ab.byteLength);
    out = new Uint8Array(ab);
  } else {
    const reader = res.body.getReader();
    const parts = [];
    let len = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      len += value.byteLength;
      onChunk(value.byteLength);
    }
    out = new Uint8Array(len);
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.byteLength; }
  }
  if (useCache && out.byteLength > 0) {
    await idbPutShard(url, out);
  }
  return out;
}

export async function decryptVaultPayload(shardUrls, keyBytesOrPassphrase, modelId, onProgress = null, expectedBytes = 0) {
  const urls = Array.isArray(shardUrls) ? shardUrls : [shardUrls];
  let loaded = 0;
  const report = (delta) => {
    loaded += delta;
    if (onProgress) onProgress(loaded, Math.max(expectedBytes || 0, loaded));
  };

  const parts = [];
  let totalLen = 0;
  for (const u of urls) {
    const arr = await fetchWithProgress(u, report, true);
    parts.push(arr);
    totalLen += arr.byteLength;
  }
  const vault = new Uint8Array(totalLen);
  let off = 0;
  for (const p of parts) { vault.set(p, off); off += p.byteLength; }

  // Validate header: [4-byte "LMAI"][1-byte version=1][12-byte IV][ciphertext + 16-byte GCM tag]
  if (vault.byteLength < 34 || vault[0] !== 0x4c || vault[1] !== 0x4d || vault[2] !== 0x41 || vault[3] !== 0x49) {
    vault.fill(0);
    throw new Error("Invalid or corrupted LemAI vault payload");
  }
  const iv = vault.slice(5, 17);
  const cipherWithTag = vault.subarray(17);

  let cryptoKey;
  if (keyBytesOrPassphrase instanceof Uint8Array) {
    cryptoKey = await globalThis.crypto.subtle.importKey("raw", keyBytesOrPassphrase, { name: "AES-GCM" }, false, ["decrypt"]);
  } else {
    const enc = new TextEncoder();
    const baseKey = await globalThis.crypto.subtle.importKey("raw", enc.encode(String(keyBytesOrPassphrase)), "PBKDF2", false, ["deriveKey"]);
    cryptoKey = await globalThis.crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: enc.encode(`lemhand-lmai-v1:${modelId}`), iterations: 120000, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
  }

  const plainBuf = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv }, cryptoKey, cipherWithTag);
  vault.fill(0);

  const view = new DataView(plainBuf);
  const metaLen = view.getUint32(0, false);
  const metaBytes = new Uint8Array(plainBuf, 4, metaLen);
  const meta = JSON.parse(new TextDecoder().decode(metaBytes));
  const weightBuf = plainBuf.slice(4 + metaLen);
  new Uint8Array(plainBuf).fill(0);
  return { meta, weightBuf };
}

export async function fetchUnpackedModel(base = "web/", onProgress = null) {
  if (base && !base.endsWith("/")) base += "/";
  const metaRes = await fetch(base + "model.json");
  if (!metaRes.ok) throw new Error(`HTTP ${metaRes.status} loading ${base}model.json`);
  const meta = await metaRes.json();
  const totalExpected = meta.total_bytes || 0;
  let loaded = 0;
  const report = (delta) => {
    loaded += delta;
    if (onProgress) onProgress(loaded, totalExpected || loaded);
  };

  let weightBuf;
  if (Array.isArray(meta.chunks) && meta.chunks.length > 0) {
    const arrays = [];
    let totalLen = 0;
    for (const cname of meta.chunks) {
      const arr = await fetchWithProgress(base + cname, report, false);
      arrays.push(arr);
      totalLen += arr.byteLength;
    }
    const merged = new Uint8Array(totalLen);
    let off = 0;
    for (const a of arrays) { merged.set(a, off); off += a.byteLength; }
    weightBuf = merged.buffer;
  } else {
    const arr = await fetchWithProgress(base + "model.bin", report, false);
    weightBuf = arr.buffer;
  }
  return { meta, weightBuf };
}

// ---------------------------------------------------------------- model
export class GPT {
  static async load(base = "web/", onProgress = null) {
    const { meta, weightBuf } = await fetchUnpackedModel(base, onProgress);
    return new GPT(meta, weightBuf);
  }

  // Load an AES-256-GCM encrypted .lmai vault (merged metadata + weights, zero plaintext JSON on wire)
  static async loadVault(shardUrls, keyBytesOrPassphrase, modelId, onProgress = null, expectedBytes = 0) {
    const { meta, weightBuf } = await decryptVaultPayload(shardUrls, keyBytesOrPassphrase, modelId, onProgress, expectedBytes);
    const instance = new GPT(meta, weightBuf);
    new Uint8Array(weightBuf).fill(0);
    return instance;
  }
  constructor(meta, buffer) {
    this.backend = "cpu";
    this.meta = meta;
    this.cfg = meta.config;
    this.tokenizer = new Tokenizer(meta.tokenizer);
    this.w = loadWeights(meta, buffer);
    const hd = this.cfg.n_embd / this.cfg.n_head;
    this.nKvHead = this.cfg.n_kv_head > 0 ? this.cfg.n_kv_head : this.cfg.n_head;
    this.kvDim = this.nKvHead * hd;
    this.kvGroup = this.cfg.n_head / this.nKvHead;
    // RoPE frequencies, computed in float32 like torch
    this.invFreq = Float32Array.from({ length: hd / 2 }, (_, i) => 1 / Math.fround(this.cfg.rope_base ** Math.fround((2 * i) / hd)));
    const { n_embd: C, mlp_hidden: Hm, vocab_size } = this.cfg;
    this._s = {
      x: new Float32Array(C),
      h: new Float32Array(C),
      qkv: new Float32Array(C + 2 * this.kvDim),
      y: new Float32Array(C),
      tmp: new Float32Array(C),
      g: new Float32Array(Hm),
      u: new Float32Array(Hm),
      logits: new Float32Array(vocab_size),
    };
    this.reset();
  }
  numParams() {
    return Object.values(this.w).reduce((s, a) => s + (a.dtype === "q4_0" ? a.rows * a.cols : a.length), 0);
  }
  reset() {
    const { n_layer, block_size } = this.cfg;
    // KV cache as a ring buffer: slot = position % block_size. Once more than
    // block_size tokens have been seen, the oldest keys/values are overwritten.
    // RoPE makes attention depend only on relative position, so cached keys stay valid.
    this.K = Array.from({ length: n_layer }, () => new Float32Array(block_size * this.kvDim));
    this.V = Array.from({ length: n_layer }, () => new Float32Array(block_size * this.kvDim));
    this.pos = 0;
  }
  windowStart() {  // absolute position of the oldest token still in view
    return Math.max(0, this.pos - this.cfg.block_size);
  }

  rope(vec, offset, hd, pos) {
    const h = hd / 2;
    for (let i = 0; i < h; i++) {
      const ang = Math.fround(pos * this.invFreq[i]);
      const c = Math.cos(ang), s = Math.sin(ang);
      const a = vec[offset + i], b = vec[offset + h + i];
      vec[offset + i] = a * c - b * s;
      vec[offset + h + i] = a * s + b * c;
    }
  }

  async prefillToken(tokenId) {
    this.step(tokenId, false);
  }

  async stepAsync(tokenId, recordAttention = false) {
    return this.step(tokenId, recordAttention);
  }

  // Feed ONE token at the next position. Returns the logits for the token after it,
  // plus attention weights per layer/head over the tokens in view (oldest first).
  step(tokenId, recordAttention = true) {
    const { n_layer, n_head, n_embd: C, block_size: W, vocab_size, mlp_hidden: Hm, norm_eps } = this.cfg;
    const w = this.w, P = this.pos, hd = C / n_head;
    const { nKvHead, kvDim, kvGroup } = this;
    const slot = P % W, start = Math.max(0, P + 1 - W), n = P + 1 - start;
    const { x, h, qkv, y, tmp, g, u } = this._s;

    // 1. token embedding (position is added inside attention by RoPE)
    const te = w["tok_emb.weight"];
    copyEmbRow(te, tokenId, C, x);

    const attention = recordAttention ? [] : null;
    const scale = 1 / Math.sqrt(hd);
    const scores = new Float32Array(n);
    for (let l = 0; l < n_layer; l++) {
      const p = `blocks.${l}.`;
      // 2a. self-attention over the tokens in the window (supports both MHA and GQA)
      rmsNorm(x, w[p + "norm1.weight"], norm_eps, h);
      matvec(w[p + "attn.qkv.weight"], h, C + 2 * kvDim, C, qkv);
      for (let hh = 0; hh < n_head; hh++) {
        this.rope(qkv, hh * hd, hd, P);               // rotate Q heads
      }
      for (let kvh = 0; kvh < nKvHead; kvh++) {
        this.rope(qkv, C + kvh * hd, hd, P);          // rotate K heads
      }
      const K = this.K[l], V = this.V[l];
      K.set(qkv.subarray(C, C + kvDim), slot * kvDim);
      V.set(qkv.subarray(C + kvDim, C + 2 * kvDim), slot * kvDim);
      const heads = recordAttention ? [] : null;
      for (let hh = 0; hh < n_head; hh++) {
        const o = hh * hd;
        const kvh = Math.floor(hh / kvGroup);
        const koBase = kvh * hd;
        for (let t = 0; t < n; t++) {
          const ko = ((start + t) % W) * kvDim + koBase;
          let s = 0;
          for (let d = 0; d < hd; d++) s += qkv[o + d] * K[ko + d];
          scores[t] = s * scale;
        }
        const a = softmax(scores);
        if (recordAttention) heads.push(a);
        for (let d = 0; d < hd; d++) y[o + d] = 0;
        for (let t = 0; t < n; t++) {
          const vo = ((start + t) % W) * kvDim + koBase, at = a[t];
          for (let d = 0; d < hd; d++) y[o + d] += at * V[vo + d];
        }
      }
      if (recordAttention) attention.push(heads);
      matvec(w[p + "attn.proj.weight"], y, C, C, tmp);
      for (let i = 0; i < C; i++) x[i] += tmp[i];
      // 2b. SwiGLU MLP: silu(W1 h) * (W3 h), then W2
      rmsNorm(x, w[p + "norm2.weight"], norm_eps, h);
      matvec(w[p + "mlp.w1.weight"], h, Hm, C, g);
      matvec(w[p + "mlp.w3.weight"], h, Hm, C, u);
      for (let i = 0; i < Hm; i++) g[i] = silu(g[i]) * u[i];
      matvec(w[p + "mlp.w2.weight"], g, C, Hm, tmp);
      for (let i = 0; i < C; i++) x[i] += tmp[i];
    }
    // 3. final RMSNorm, then score every vocabulary token (tied output weights)
    rmsNorm(x, w["norm_f.weight"], norm_eps, h);
    const outLogits = recordAttention ? new Float32Array(vocab_size) : this._s.logits;
    const logits = matvec(te, h, vocab_size, C, outLogits);
    this.pos++;
    return { logits, attention, start };
  }
}

// ---------------------------------------------------------------- sampling
// Repetition penalty -> temperature -> top-k -> top-p -> sample (same order as model.py).
// Returns the sampled token plus what each stage did, for display.
export function sample(logits, context, {
  temperature = 0.7, topK = 40, topP = 0.95, repetitionPenalty = 1.1, rand = Math.random,
} = {}) {
  const V = logits.length;
  const raw = softmax(logits, 1);
  const order = Array.from(raw.keys()).sort((a, b) => raw[b] - raw[a]);
  const adj = Float32Array.from(logits);
  const penalized = new Set();
  if (repetitionPenalty !== 1) {
    for (const id of new Set(context)) {
      adj[id] = adj[id] > 0 ? adj[id] / repetitionPenalty : adj[id] * repetitionPenalty;
      penalized.add(id);
    }
  }
  const removed = new Map();  // id -> "top-k" | "top-p"
  let final;
  if (temperature <= 0) {
    let best = 0;
    for (let i = 1; i < V; i++) if (adj[i] > adj[best]) best = i;
    final = new Float32Array(V); final[best] = 1;
  } else {
    const byAdj = Array.from(adj.keys()).sort((a, b) => adj[b] - adj[a]);
    const masked = Float32Array.from(adj, (v) => v / temperature);
    if (topK > 0) for (const id of byAdj.slice(topK)) { masked[id] = -Infinity; removed.set(id, "top-k"); }
    if (topP < 1) {
      const p = softmax(masked);
      let cum = 0;
      for (const id of byAdj) {
        if (masked[id] === -Infinity) continue;
        if (cum >= topP) { masked[id] = -Infinity; removed.set(id, "top-p"); }
        cum += p[id];
      }
    }
    final = softmax(masked);
  }
  let r = rand(), id = -1;
  for (let i = 0; i < V; i++) { if (final[i] <= 0) continue; r -= final[i]; id = i; if (r <= 0) break; }
  return { id, raw, final, order, penalized, removed };
}
