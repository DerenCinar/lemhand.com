// Custom WebGPU Compute Inference Engine for LemAI / LemHand models.
// Runs decrypted GPT v2 & v3 checkpoints (both MHA & GQA, both int8 & q4_0 weights)
// directly on the visitor's GPU via WGSL compute shaders with zero external ML libraries.
import { Tokenizer } from "./gpt.js";

const WGSL_COMMON = /* wgsl */`
struct StepState {
  pos: u32,
  tokenId: u32,
  start: u32,
  n: u32,
};
`;

const SHADER_EMBED_INT8 = WGSL_COMMON + /* wgsl */`
struct Params { cols: u32, _p0: u32, _p1: u32, _p2: u32 };
@group(0) @binding(0) var<uniform> stepState: StepState;
@group(0) @binding(1) var<uniform> params: Params;
@group(0) @binding(2) var<storage, read> W: array<u32>;
@group(0) @binding(3) var<storage, read> scales: array<f32>;
@group(0) @binding(4) var<storage, read_write> outX: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  if (c >= params.cols) { return; }
  let r = stepState.tokenId;
  let wordsPerRow = params.cols / 4u;
  let wIdx = r * wordsPerRow + (c / 4u);
  let shift = (c % 4u) * 8u;
  let q = f32(i32(((W[wIdx] >> shift) & 0xFFu) ^ 0x80u) - 128);
  outX[c] = q * scales[r];
}
`;

const SHADER_EMBED_Q4 = WGSL_COMMON + /* wgsl */`
struct Params { cols: u32, groupSize: u32, _p0: u32, _p1: u32 };
@group(0) @binding(0) var<uniform> stepState: StepState;
@group(0) @binding(1) var<uniform> params: Params;
@group(0) @binding(2) var<storage, read> W: array<u32>;
@group(0) @binding(3) var<storage, read> scales: array<f32>;
@group(0) @binding(4) var<storage, read_write> outX: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  if (c >= params.cols) { return; }
  let r = stepState.tokenId;
  let nGroups = params.cols / params.groupSize;
  let g = c / params.groupSize;
  let byteIdx = r * (params.cols / 2u) + (c / 2u);
  let word = W[byteIdx / 4u];
  let byteVal = (word >> ((byteIdx % 4u) * 8u)) & 0xFFu;
  let nib = select(byteVal & 0xFu, (byteVal >> 4u) & 0xFu, (c % 2u) == 1u);
  outX[c] = f32(i32(nib) - 8) * scales[r * nGroups + g];
}
`;

const SHADER_RMSNORM = /* wgsl */`
struct NormParams { dim: u32, epsBits: u32, _p0: u32, _p1: u32 };
@group(0) @binding(0) var<uniform> params: NormParams;
@group(0) @binding(1) var<storage, read> inX: array<f32>;
@group(0) @binding(2) var<storage, read> gamma: array<f32>;
@group(0) @binding(3) var<storage, read_write> outH: array<f32>;

var<workgroup> smem: array<f32, 64>;

@compute @workgroup_size(64)
fn main(@builtin(local_invocation_id) lidVec: vec3<u32>) {
  let lid = lidVec.x;
  let dim = params.dim;
  var sumSq: f32 = 0.0;
  for (var i = lid; i < dim; i += 64u) {
    let v = inX[i];
    sumSq += v * v;
  }
  smem[lid] = sumSq;
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride >>= 1u) {
    if (lid < stride) {
      smem[lid] += smem[lid + stride];
    }
    workgroupBarrier();
  }
  let inv = inverseSqrt(smem[0] / f32(dim) + bitcast<f32>(params.epsBits));
  for (var i = lid; i < dim; i += 64u) {
    outH[i] = inX[i] * inv * gamma[i];
  }
}
`;

const SHADER_MATVEC_INT8 = /* wgsl */`
struct MatParams { rows: u32, cols: u32, _p0: u32, _p1: u32 };
@group(0) @binding(0) var<uniform> params: MatParams;
@group(0) @binding(1) var<storage, read> W: array<u32>;
@group(0) @binding(2) var<storage, read> scales: array<f32>;
@group(0) @binding(3) var<storage, read> x: array<f32>;
@group(0) @binding(4) var<storage, read_write> outVec: array<f32>;

var<workgroup> smem: array<f32, 64>;

@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_id) lidVec: vec3<u32>) {
  let r = wg.x;
  if (r >= params.rows) { return; }
  let lid = lidVec.x;
  let wordsPerRow = params.cols / 4u;
  let rowWordBase = r * wordsPerRow;
  var acc: f32 = 0.0;
  for (var wi = lid; wi < wordsPerRow; wi += 64u) {
    let word = W[rowWordBase + wi];
    let xBase = wi * 4u;
    let w0 = f32(i32((word & 0xFFu) ^ 0x80u) - 128);
    let w1 = f32(i32(((word >> 8u) & 0xFFu) ^ 0x80u) - 128);
    let w2 = f32(i32(((word >> 16u) & 0xFFu) ^ 0x80u) - 128);
    let w3 = f32(i32(((word >> 24u) & 0xFFu) ^ 0x80u) - 128);
    acc += w0 * x[xBase] + w1 * x[xBase + 1u] + w2 * x[xBase + 2u] + w3 * x[xBase + 3u];
  }
  smem[lid] = acc;
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride >>= 1u) {
    if (lid < stride) {
      smem[lid] += smem[lid + stride];
    }
    workgroupBarrier();
  }
  if (lid == 0u) {
    outVec[r] = smem[0] * scales[r];
  }
}
`;

const SHADER_MATVEC_Q4 = /* wgsl */`
struct MatParams { rows: u32, cols: u32, nGroups: u32, _p0: u32 };
@group(0) @binding(0) var<uniform> params: MatParams;
@group(0) @binding(1) var<storage, read> W: array<u32>;
@group(0) @binding(2) var<storage, read> scales: array<f32>;
@group(0) @binding(3) var<storage, read> x: array<f32>;
@group(0) @binding(4) var<storage, read_write> outVec: array<f32>;

var<workgroup> smem: array<f32, 64>;

@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_id) lidVec: vec3<u32>) {
  let r = wg.x;
  if (r >= params.rows) { return; }
  let lid = lidVec.x;
  let nGroups = params.nGroups;
  // Each 32-weight group = 16 bytes = 4 u32 words
  let rowWordBase = r * nGroups * 4u;
  let scaleBase = r * nGroups;
  var acc: f32 = 0.0;
  for (var g = lid; g < nGroups; g += 64u) {
    let gWordBase = rowWordBase + g * 4u;
    let xGroupBase = g * 32u;
    var gSum: f32 = 0.0;
    for (var s = 0u; s < 4u; s++) {
      let word = W[gWordBase + s];
      let xb = xGroupBase + s * 8u;
      gSum += f32(i32(word & 0xFu) - 8) * x[xb];
      gSum += f32(i32((word >> 4u) & 0xFu) - 8) * x[xb + 1u];
      gSum += f32(i32((word >> 8u) & 0xFu) - 8) * x[xb + 2u];
      gSum += f32(i32((word >> 12u) & 0xFu) - 8) * x[xb + 3u];
      gSum += f32(i32((word >> 16u) & 0xFu) - 8) * x[xb + 4u];
      gSum += f32(i32((word >> 20u) & 0xFu) - 8) * x[xb + 5u];
      gSum += f32(i32((word >> 24u) & 0xFu) - 8) * x[xb + 6u];
      gSum += f32(i32((word >> 28u) & 0xFu) - 8) * x[xb + 7u];
    }
    acc += gSum * scales[scaleBase + g];
  }
  smem[lid] = acc;
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride >>= 1u) {
    if (lid < stride) {
      smem[lid] += smem[lid + stride];
    }
    workgroupBarrier();
  }
  if (lid == 0u) {
    outVec[r] = smem[0];
  }
}
`;

const SHADER_ROPE_KV = WGSL_COMMON + /* wgsl */`
struct AttnCfg {
  nHead: u32,
  nKvHead: u32,
  headDim: u32,
  kvDim: u32,
  C: u32,
  blockSize: u32,
  kvGroup: u32,
  scaleBits: u32,
};
@group(0) @binding(0) var<uniform> stepState: StepState;
@group(0) @binding(1) var<uniform> cfg: AttnCfg;
@group(0) @binding(2) var<storage, read> invFreq: array<f32>;
@group(0) @binding(3) var<storage, read_write> qkv: array<f32>;
@group(0) @binding(4) var<storage, read_write> kCache: array<f32>;
@group(0) @binding(5) var<storage, read_write> vCache: array<f32>;

@compute @workgroup_size(128)
fn main(@builtin(local_invocation_id) lidVec: vec3<u32>) {
  let lid = lidVec.x;
  let hd = cfg.headDim;
  let halfHd = hd / 2u;
  let posF = f32(stepState.pos);
  let totalQPairs = cfg.nHead * halfHd;
  for (var idx = lid; idx < totalQPairs; idx += 128u) {
    let hh = idx / halfHd;
    let i = idx % halfHd;
    let ang = posF * invFreq[i];
    let c = cos(ang);
    let s = sin(ang);
    let off = hh * hd;
    let a = qkv[off + i];
    let b = qkv[off + halfHd + i];
    qkv[off + i] = a * c - b * s;
    qkv[off + halfHd + i] = a * s + b * c;
  }

  let totalKPairs = cfg.nKvHead * halfHd;
  let slotBase = (stepState.pos % cfg.blockSize) * cfg.kvDim;
  for (var idx = lid; idx < totalKPairs; idx += 128u) {
    let kvh = idx / halfHd;
    let i = idx % halfHd;
    let ang = posF * invFreq[i];
    let c = cos(ang);
    let s = sin(ang);
    let off = cfg.C + kvh * hd;
    let a = qkv[off + i];
    let b = qkv[off + halfHd + i];
    let ra = a * c - b * s;
    let rb = a * s + b * c;
    let kvOff = kvh * hd;
    kCache[slotBase + kvOff + i] = ra;
    kCache[slotBase + kvOff + halfHd + i] = rb;
  }

  for (var idx = lid; idx < cfg.kvDim; idx += 128u) {
    vCache[slotBase + idx] = qkv[cfg.C + cfg.kvDim + idx];
  }
}
`;

const SHADER_GQA_ATTN = WGSL_COMMON + /* wgsl */`
struct AttnCfg {
  nHead: u32,
  nKvHead: u32,
  headDim: u32,
  kvDim: u32,
  C: u32,
  blockSize: u32,
  kvGroup: u32,
  scaleBits: u32,
};
@group(0) @binding(0) var<uniform> stepState: StepState;
@group(0) @binding(1) var<uniform> cfg: AttnCfg;
@group(0) @binding(2) var<storage, read> qkv: array<f32>;
@group(0) @binding(3) var<storage, read> kCache: array<f32>;
@group(0) @binding(4) var<storage, read> vCache: array<f32>;
@group(0) @binding(5) var<storage, read_write> scores: array<f32>;
@group(0) @binding(6) var<storage, read_write> outY: array<f32>;

var<workgroup> smem: array<f32, 64>;

@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_id) lidVec: vec3<u32>) {
  let hh = wg.x;
  if (hh >= cfg.nHead) { return; }
  let lid = lidVec.x;
  let hd = cfg.headDim;
  let qBase = hh * hd;
  let kvh = hh / cfg.kvGroup;
  let kvHeadOff = kvh * hd;
  let scoreBase = hh * cfg.blockSize;
  let attnScale = bitcast<f32>(cfg.scaleBits);
  let n = stepState.n;
  let start = stepState.start;

  // 1. Q.K scaled scores + max reduction
  var localMax: f32 = -1e30;
  for (var t = lid; t < n; t += 64u) {
    let slot = (start + t) % cfg.blockSize;
    let ko = slot * cfg.kvDim + kvHeadOff;
    var dot: f32 = 0.0;
    for (var d = 0u; d < hd; d++) {
      dot += qkv[qBase + d] * kCache[ko + d];
    }
    let sc = dot * attnScale;
    scores[scoreBase + t] = sc;
    localMax = max(localMax, sc);
  }
  smem[lid] = localMax;
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride >>= 1u) {
    if (lid < stride) {
      smem[lid] = max(smem[lid], smem[lid + stride]);
    }
    workgroupBarrier();
  }
  let gMax = smem[0];

  // 2. Softmax exp + sum reduction
  var localSum: f32 = 0.0;
  for (var t = lid; t < n; t += 64u) {
    let e = exp(scores[scoreBase + t] - gMax);
    scores[scoreBase + t] = e;
    localSum += e;
  }
  smem[lid] = localSum;
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride >>= 1u) {
    if (lid < stride) {
      smem[lid] += smem[lid + stride];
    }
    workgroupBarrier();
  }
  let invSum = 1.0 / max(smem[0], 1e-20);

  // 3. Weighted sum of V across dims
  for (var d = lid; d < hd; d += 64u) {
    var acc: f32 = 0.0;
    for (var t = 0u; t < n; t++) {
      let slot = (start + t) % cfg.blockSize;
      acc += scores[scoreBase + t] * vCache[slot * cfg.kvDim + kvHeadOff + d];
    }
    outY[qBase + d] = acc * invSum;
  }
}
`;

const SHADER_SWIGLU = /* wgsl */`
struct VecParams { n: u32, _p0: u32, _p1: u32, _p2: u32 };
@group(0) @binding(0) var<uniform> params: VecParams;
@group(0) @binding(1) var<storage, read_write> g: array<f32>;
@group(0) @binding(2) var<storage, read> u: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.n) { return; }
  let gv = g[i];
  let sig = 1.0 / (1.0 + exp(-gv));
  g[i] = (gv * sig) * u[i];
}
`;

const SHADER_RES_ADD = /* wgsl */`
struct VecParams { n: u32, _p0: u32, _p1: u32, _p2: u32 };
@group(0) @binding(0) var<uniform> params: VecParams;
@group(0) @binding(1) var<storage, read_write> x: array<f32>;
@group(0) @binding(2) var<storage, read> tmp: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.n) { return; }
  x[i] += tmp[i];
}
`;

function align4(bytes) {
  return (bytes + 3) & ~3;
}

export class WebGPUGPT {
  static isAvailable() {
    return typeof navigator !== "undefined" && Boolean(navigator.gpu);
  }

  static async create(meta, weightBuf) {
    if (!WebGPUGPT.isAvailable()) {
      throw new Error("WebGPU unavailable");
    }
    const cfg = meta.config;
    const C = cfg.n_embd;
    const Hm = cfg.mlp_hidden;
    const nHead = cfg.n_head;
    const nKvHead = cfg.n_kv_head > 0 ? cfg.n_kv_head : nHead;
    const hd = C / nHead;
    if (C % 4 !== 0 || Hm % 4 !== 0 || hd % 2 !== 0 || nHead % nKvHead !== 0) {
      throw new Error("Model dimensions unsupported by aligned WebGPU kernels");
    }

    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("No WebGPU adapter available");

    const maxSB = adapter.limits?.maxStorageBufferBindingSize || (128 << 20);
    const maxB = adapter.limits?.maxBufferSize || (256 << 20);
    const wantMaxBuf = Math.min(maxSB, maxB, 256 << 20);
    const reqLimits = wantMaxBuf > (128 << 20)
      ? { maxStorageBufferBindingSize: wantMaxBuf, maxBufferSize: wantMaxBuf }
      : undefined;
    const device = await adapter.requestDevice(reqLimits ? { requiredLimits: reqLimits } : {});

    device.pushErrorScope("validation");
    const gpu = new WebGPUGPT(meta, weightBuf, device);
    const valErr = await device.popErrorScope();
    if (valErr) {
      gpu.destroy();
      throw new Error(`WebGPU shader validation failed: ${valErr.message || valErr}`);
    }
    await gpu._verifyReady();
    return gpu;
  }

  constructor(meta, buffer, device) {
    this.backend = "webgpu";
    this.meta = meta;
    this.cfg = meta.config;
    this.tokenizer = new Tokenizer(meta.tokenizer);
    this.device = device;
    this._allBuffers = [];

    const { n_layer, n_head, n_embd: C, block_size: W, mlp_hidden: Hm, vocab_size: V, norm_eps, rope_base } = this.cfg;
    const hd = C / n_head;
    const nKvHead = this.cfg.n_kv_head > 0 ? this.cfg.n_kv_head : n_head;
    const kvDim = nKvHead * hd;
    const kvGroup = n_head / nKvHead;

    this.C = C;
    this.V = V;
    this.W = W;
    this.nHead = n_head;
    this.kvDim = kvDim;
    this.pos = 0;

    // Upload raw quantized / norm weight tensors once to GPU storage buffers
    this._weightBufs = {};
    for (const [name, t] of Object.entries(meta.tensors)) {
      const elems = t.shape.reduce((a, b) => a * b, 1);
      let byteLen;
      if (t.dtype === "float32") byteLen = elems * 4;
      else if (t.dtype === "int8") byteLen = elems;
      else if (t.dtype === "q4_0") byteLen = elems >> 1;
      else throw new Error(`WebGPU unsupported dtype ${t.dtype} (${name})`);
      this._weightBufs[name] = this._makeStorageFromBytes(new Uint8Array(buffer, t.offset, byteLen), `w:${name}`);
    }

    // Activation & scratch GPU buffers
    const f32Storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
    this._x = this._allocBuf(C * 4, f32Storage, "x");
    this._h = this._allocBuf(C * 4, f32Storage, "h");
    this._qkv = this._allocBuf((C + 2 * kvDim) * 4, f32Storage, "qkv");
    this._y = this._allocBuf(C * 4, f32Storage, "y");
    this._tmp = this._allocBuf(C * 4, f32Storage, "tmp");
    this._g = this._allocBuf(Hm * 4, f32Storage, "g");
    this._u = this._allocBuf(Hm * 4, f32Storage, "u");
    this._scores = this._allocBuf(n_head * W * 4, f32Storage, "scores");
    this._logits = this._allocBuf(V * 4, f32Storage, "logits");
    this._readback = this._allocBuf(V * 4, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, "readback");

    this._kCaches = Array.from({ length: n_layer }, (_, l) => this._allocBuf(W * kvDim * 4, f32Storage, `k:${l}`));
    this._vCaches = Array.from({ length: n_layer }, (_, l) => this._allocBuf(W * kvDim * 4, f32Storage, `v:${l}`));

    const invFreq = Float32Array.from({ length: hd / 2 }, (_, i) => 1 / Math.fround(rope_base ** Math.fround((2 * i) / hd)));
    this._invFreq = this._makeStorageFromBytes(new Uint8Array(invFreq.buffer), "invFreq");

    // Step uniform updated before each token dispatch
    this._stepUniformData = new Uint32Array(4);
    this._stepUniform = this._allocBuf(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, "stepState");

    const f32Bits = (v) => new Uint32Array(new Float32Array([v]).buffer)[0];
    this._attnCfgUniform = this._makeUniform(new Uint32Array([
      n_head, nKvHead, hd, kvDim, C, W, kvGroup, f32Bits(1 / Math.sqrt(hd)),
    ]), "attnCfg");
    this._normCUniform = this._makeUniform(new Uint32Array([C, f32Bits(norm_eps), 0, 0]), "normC");
    this._vecCUniform = this._makeUniform(new Uint32Array([C, 0, 0, 0]), "vecC");
    this._vecHmUniform = this._makeUniform(new Uint32Array([Hm, 0, 0, 0]), "vecHm");

    // Compile compute pipelines
    const teMeta = meta.tensors["tok_emb.weight"];
    this._tokIsQ4 = teMeta.dtype === "q4_0";
    this._pipEmbed = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: this._tokIsQ4 ? SHADER_EMBED_Q4 : SHADER_EMBED_INT8 }), entryPoint: "main" },
    });
    this._pipNorm = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: SHADER_RMSNORM }), entryPoint: "main" },
    });
    this._pipMatInt8 = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: SHADER_MATVEC_INT8 }), entryPoint: "main" },
    });
    this._pipMatQ4 = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: SHADER_MATVEC_Q4 }), entryPoint: "main" },
    });
    this._pipRope = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: SHADER_ROPE_KV }), entryPoint: "main" },
    });
    this._pipAttn = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: SHADER_GQA_ATTN }), entryPoint: "main" },
    });
    this._pipSwiglu = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: SHADER_SWIGLU }), entryPoint: "main" },
    });
    this._pipResAdd = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: SHADER_RES_ADD }), entryPoint: "main" },
    });

    // Pre-build bind groups once so forward pass incurs zero descriptor churn
    const embedParams = this._tokIsQ4
      ? this._makeUniform(new Uint32Array([C, teMeta.group_size || 32, 0, 0]), "embedP")
      : this._makeUniform(new Uint32Array([C, 0, 0, 0]), "embedP");
    this._bgEmbed = this._bind(this._pipEmbed, [
      this._stepUniform, embedParams, this._weightBufs["tok_emb.weight"], this._weightBufs["tok_emb.weight.scale"], this._x,
    ]);

    this._bgSwiglu = this._bind(this._pipSwiglu, [this._vecHmUniform, this._g, this._u]);
    this._bgResTmp = this._bind(this._pipResAdd, [this._vecCUniform, this._x, this._tmp]);
    this._bgFinalNorm = this._bind(this._pipNorm, [
      this._normCUniform, this._x, this._weightBufs["norm_f.weight"], this._h,
    ]);
    this._headOp = this._makeMatvecOp("tok_emb.weight", this._h, this._logits);

    this._layers = [];
    for (let l = 0; l < n_layer; l++) {
      const p = `blocks.${l}.`;
      this._layers.push({
        norm1: this._bind(this._pipNorm, [this._normCUniform, this._x, this._weightBufs[p + "norm1.weight"], this._h]),
        qkv: this._makeMatvecOp(p + "attn.qkv.weight", this._h, this._qkv),
        rope: this._bind(this._pipRope, [
          this._stepUniform, this._attnCfgUniform, this._invFreq, this._qkv, this._kCaches[l], this._vCaches[l],
        ]),
        attn: this._bind(this._pipAttn, [
          this._stepUniform, this._attnCfgUniform, this._qkv, this._kCaches[l], this._vCaches[l], this._scores, this._y,
        ]),
        proj: this._makeMatvecOp(p + "attn.proj.weight", this._y, this._tmp),
        norm2: this._bind(this._pipNorm, [this._normCUniform, this._x, this._weightBufs[p + "norm2.weight"], this._h]),
        w1: this._makeMatvecOp(p + "mlp.w1.weight", this._h, this._g),
        w3: this._makeMatvecOp(p + "mlp.w3.weight", this._h, this._u),
        w2: this._makeMatvecOp(p + "mlp.w2.weight", this._g, this._tmp),
      });
    }
  }

  _allocBuf(byteLen, usage, label) {
    const size = Math.max(4, align4(byteLen));
    const buf = this.device.createBuffer({ size, usage, label });
    this._allBuffers.push(buf);
    return buf;
  }

  _makeStorageFromBytes(bytes, label) {
    const size = Math.max(4, align4(bytes.byteLength));
    const buf = this._allocBuf(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label);
    const padded = size === bytes.byteLength ? bytes : (() => { const a = new Uint8Array(size); a.set(bytes); return a; })();
    this.device.queue.writeBuffer(buf, 0, padded);
    return buf;
  }

  _makeUniform(u32Arr, label) {
    const buf = this._allocBuf(Math.max(16, u32Arr.byteLength), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label);
    this.device.queue.writeBuffer(buf, 0, u32Arr);
    return buf;
  }

  _bind(pipeline, buffers) {
    return this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  }

  _makeMatvecOp(tensorName, inBuf, outBuf) {
    const t = this.meta.tensors[tensorName];
    const [rows, cols] = t.shape;
    const isQ4 = t.dtype === "q4_0";
    const pipeline = isQ4 ? this._pipMatQ4 : this._pipMatInt8;
    const paramData = isQ4
      ? new Uint32Array([rows, cols, cols / (t.group_size || 32), 0])
      : new Uint32Array([rows, cols, 0, 0]);
    const paramBuf = this._makeUniform(paramData, `p:${tensorName}`);
    const bg = this._bind(pipeline, [
      paramBuf,
      this._weightBufs[tensorName],
      this._weightBufs[t.scale],
      inBuf,
      outBuf,
    ]);
    return { pipeline, bg, rows };
  }

  async _verifyReady() {
    await this.device.queue.onSubmittedWorkDone();
  }

  numParams() {
    let total = 0;
    for (const [name, t] of Object.entries(this.meta.tensors)) {
      if (name.endsWith(".scale")) continue;
      total += t.shape.reduce((a, b) => a * b, 1);
    }
    return total;
  }

  reset() {
    this.pos = 0;
  }

  windowStart() {
    return Math.max(0, this.pos - this.W);
  }

  _encodeTransformerPass(enc, tokenId) {
    const P = this.pos;
    const start = Math.max(0, P + 1 - this.W);
    const n = P + 1 - start;
    this._stepUniformData[0] = P;
    this._stepUniformData[1] = tokenId;
    this._stepUniformData[2] = start;
    this._stepUniformData[3] = n;
    this.device.queue.writeBuffer(this._stepUniform, 0, this._stepUniformData);

    const pass = enc.beginComputePass();
    pass.setPipeline(this._pipEmbed);
    pass.setBindGroup(0, this._bgEmbed);
    pass.dispatchWorkgroups(Math.ceil(this.C / 64));

    const wgC = Math.ceil(this.C / 64);
    const wgHm = Math.ceil(this.cfg.mlp_hidden / 64);

    for (const L of this._layers) {
      pass.setPipeline(this._pipNorm);
      pass.setBindGroup(0, L.norm1);
      pass.dispatchWorkgroups(1);

      pass.setPipeline(L.qkv.pipeline);
      pass.setBindGroup(0, L.qkv.bg);
      pass.dispatchWorkgroups(L.qkv.rows);

      pass.setPipeline(this._pipRope);
      pass.setBindGroup(0, L.rope);
      pass.dispatchWorkgroups(1);

      pass.setPipeline(this._pipAttn);
      pass.setBindGroup(0, L.attn);
      pass.dispatchWorkgroups(this.nHead);

      pass.setPipeline(L.proj.pipeline);
      pass.setBindGroup(0, L.proj.bg);
      pass.dispatchWorkgroups(L.proj.rows);

      pass.setPipeline(this._pipResAdd);
      pass.setBindGroup(0, this._bgResTmp);
      pass.dispatchWorkgroups(wgC);

      pass.setPipeline(this._pipNorm);
      pass.setBindGroup(0, L.norm2);
      pass.dispatchWorkgroups(1);

      pass.setPipeline(L.w1.pipeline);
      pass.setBindGroup(0, L.w1.bg);
      pass.dispatchWorkgroups(L.w1.rows);

      pass.setPipeline(L.w3.pipeline);
      pass.setBindGroup(0, L.w3.bg);
      pass.dispatchWorkgroups(L.w3.rows);

      pass.setPipeline(this._pipSwiglu);
      pass.setBindGroup(0, this._bgSwiglu);
      pass.dispatchWorkgroups(wgHm);

      pass.setPipeline(L.w2.pipeline);
      pass.setBindGroup(0, L.w2.bg);
      pass.dispatchWorkgroups(L.w2.rows);

      pass.setPipeline(this._pipResAdd);
      pass.setBindGroup(0, this._bgResTmp);
      pass.dispatchWorkgroups(wgC);
    }
    return { pass, start };
  }

  async prefillToken(tokenId) {
    const enc = this.device.createCommandEncoder();
    const { pass } = this._encodeTransformerPass(enc, tokenId);
    pass.end();
    this.device.queue.submit([enc.finish()]);
    this.pos++;
  }

  async stepAsync(tokenId) {
    const enc = this.device.createCommandEncoder();
    const { pass, start } = this._encodeTransformerPass(enc, tokenId);

    pass.setPipeline(this._pipNorm);
    pass.setBindGroup(0, this._bgFinalNorm);
    pass.dispatchWorkgroups(1);

    pass.setPipeline(this._headOp.pipeline);
    pass.setBindGroup(0, this._headOp.bg);
    pass.dispatchWorkgroups(this._headOp.rows);
    pass.end();

    enc.copyBufferToBuffer(this._logits, 0, this._readback, 0, this.V * 4);
    this.device.queue.submit([enc.finish()]);

    await this._readback.mapAsync(GPUMapMode.READ);
    const mapped = new Float32Array(this._readback.getMappedRange());
    const logits = new Float32Array(mapped);
    this._readback.unmap();
    this.pos++;
    return { logits, attention: null, start };
  }

  destroy() {
    for (const b of this._allBuffers) {
      try { b.destroy(); } catch { /* ignore */ }
    }
    this._allBuffers = [];
    try { this.device?.destroy?.(); } catch { /* ignore */ }
  }
}
