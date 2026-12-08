// Web Worker for LemAI browser inference — supports main chat models (WebGPU + CPU),
// encrypted .lmai vaults, internal Python tool-maker (LemAI-Py), and streaming specialists.
import { GPT, decryptVaultPayload, fetchUnpackedModel, sample } from "./gpt.js";
import { WebGPUGPT } from "./webgpu_gpt.js";

let model = null;
let loadedKey = "";
let pyModel = null;
let pyLoadedKey = "";
const specialists = new Map(); // slot -> { key, instance }
let stopRequested = false;

const yieldEventLoop = () => new Promise((r) => setTimeout(r, 0));

async function loadAnyModel(cfg, onProgress, preferWebGpu = false) {
  const { meta, weightBuf } = (cfg.vault && Array.isArray(cfg.shards) && cfg.shards.length > 0)
    ? await decryptVaultPayload(cfg.shards, cfg.keyMaterial, cfg.id, onProgress, cfg.estBytes || 0)
    : await fetchUnpackedModel(cfg.base, onProgress);

  let inst = null;
  if (preferWebGpu && WebGPUGPT.isAvailable()) {
    try {
      inst = await WebGPUGPT.create(meta, weightBuf);
    } catch {
      inst = null;
    }
  }
  if (!inst) {
    inst = new GPT(meta, weightBuf);
  }
  new Uint8Array(weightBuf).fill(0);
  return inst;
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  if (msg.type === "stop") {
    stopRequested = true;
    return;
  }

  if (msg.type === "load") {
    try {
      const key = msg.vault ? `vault:${msg.id}:${(msg.shards || []).join(",")}` : `raw:${msg.base}`;
      if (model && loadedKey === key) {
        self.postMessage({
          type: "loaded",
          id: msg.id,
          backend: model.backend || "cpu",
          params: model.numParams(),
          step: model.meta.step,
          valLoss: model.meta.val_loss,
        });
        return;
      }
      model?.destroy?.();
      model = null;
      loadedKey = "";
      self.postMessage({ type: "progress", id: msg.id, loaded: 0, total: msg.estBytes || 1, phase: "downloading" });
      model = await loadAnyModel(msg, (loaded, total) => {
        self.postMessage({ type: "progress", id: msg.id, loaded, total, phase: "downloading" });
      }, msg.preferWebGpu !== false);
      loadedKey = key;
      self.postMessage({
        type: "loaded",
        id: msg.id,
        backend: model.backend || "cpu",
        params: model.numParams(),
        step: model.meta.step,
        valLoss: model.meta.val_loss,
      });
    } catch (err) {
      self.postMessage({ type: "error", id: msg.id, message: String(err?.message || err) });
    }
    return;
  }

  // Internal-only Python tool-maker inference (never directly exposed to user chat)
  if (msg.type === "pyTool") {
    stopRequested = false;
    try {
      const { reqId, task, pyCfg } = msg;
      const key = pyCfg.vault ? `vault:${pyCfg.id}:${(pyCfg.shards || []).join(",")}` : `raw:${pyCfg.base}`;
      if (!pyModel || pyLoadedKey !== key) {
        self.postMessage({ type: "pyStatus", reqId, text: "Loading internal Python tool-maker (5.4 MB)..." });
        pyModel = await loadAnyModel(pyCfg, (loaded, total) => {
          const pct = Math.min(99, Math.round((loaded / Math.max(1, total)) * 100));
          self.postMessage({ type: "pyStatus", reqId, text: `Loading Python tool-maker (${pct}%)...` });
        });
        pyLoadedKey = key;
      }
      if (stopRequested) {
        self.postMessage({ type: "pyToolDone", reqId, code: "", stopped: true });
        return;
      }
      self.postMessage({ type: "pyStatus", reqId, text: "Writing custom Python tool..." });
      pyModel.reset();
      const prompt = `# Task: ${task}\n`;
      const ids = pyModel.tokenizer.encode(prompt);
      let logits;
      for (let i = 0; i < ids.length; i++) {
        if (i > 0 && i % 16 === 0) await yieldEventLoop();
        if (stopRequested) {
          self.postMessage({ type: "pyToolDone", reqId, code: "", stopped: true });
          return;
        }
        logits = pyModel.step(ids[i], false).logits;
      }

      let code = "";
      for (let step = 0; step < 190; step++) {
        await yieldEventLoop();
        if (stopRequested) break;
        const picked = sample(logits, [], { temperature: 0 });
        if (picked.id < 0) break;
        code += pyModel.tokenizer.decode([picked.id]);
        if (code.includes("# End") || code.includes("\n# Task:")) break;
        logits = pyModel.step(picked.id, false).logits;
      }
      self.postMessage({ type: "pyToolDone", reqId, code, stopped: stopRequested });
    } catch (err) {
      self.postMessage({ type: "pyToolError", reqId: msg.reqId, message: String(err?.message || err) });
    }
    return;
  }

  // Specialist streaming generation for LemAI Canvas (/canvas) and LemAI Writer (/write)
  if (msg.type === "specialistGenerate") {
    stopRequested = false;
    try {
      const { reqId, slot, label, cfg, prompt, stopMarkers = [], includeStopMarker = false, params = {} } = msg;
      const key = cfg.vault ? `vault:${cfg.id}:${(cfg.shards || []).join(",")}` : `raw:${cfg.base}`;
      let entry = specialists.get(slot);
      if (!entry || entry.key !== key) {
        self.postMessage({
          type: "specialistStatus",
          reqId,
          slot,
          text: `Loading ${label} (${((cfg.estBytes || 15e6) / 1e6).toFixed(0)} MB)...`,
          pct: 2,
        });
        const inst = await loadAnyModel(cfg, (loaded, total) => {
          const pct = Math.min(99, Math.round((loaded / Math.max(1, total)) * 100));
          self.postMessage({
            type: "specialistStatus",
            reqId,
            slot,
            text: pct >= 99 ? `Decrypting ${label}...` : `Loading ${label}: ${(loaded / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB (${pct}%)`,
            pct,
          });
        });
        entry = { key, instance: inst };
        specialists.set(slot, entry);
      }
      if (stopRequested) {
        self.postMessage({ type: "specialistDone", reqId, slot, text: "", stopped: true, tokens: 0, tokPerSec: 0 });
        return;
      }

      const sp = entry.instance;
      const maxCtx = Math.max(900, (sp.cfg?.block_size || 1024) - 4);
      const maxTokens = Math.max(32, Math.min(maxCtx, Number(params.maxTokens ?? 900)));
      const temperature = Number(params.temperature ?? 0.35);
      const topK = Number(params.topK ?? 35);
      const topP = Number(params.topP ?? 0.92);
      const repetitionPenalty = Number(params.repetitionPenalty ?? 1.06);

      sp.reset();
      const promptIds = sp.tokenizer.encode(prompt);
      const maxPrompt = Math.max(1, sp.cfg.block_size - 32);
      const trimmed = promptIds.length > maxPrompt ? promptIds.slice(promptIds.length - maxPrompt) : promptIds;

      self.postMessage({ type: "specialistStatus", reqId, slot, text: `${label} is generating...`, pct: 100 });

      let logits;
      for (let i = 0; i < trimmed.length; i++) {
        if (i > 0 && i % 12 === 0) await yieldEventLoop();
        if (stopRequested) {
          self.postMessage({ type: "specialistDone", reqId, slot, text: "", stopped: true, tokens: 0, tokPerSec: 0 });
          return;
        }
        logits = sp.step(trimmed[i], false).logits;
      }

      const genIds = [];
      let fullText = "";
      const t0 = performance.now();

      for (let step = 0; step < maxTokens; step++) {
        await yieldEventLoop();
        if (stopRequested) break;
        const picked = sample(logits, genIds.slice(-128), {
          temperature,
          topK,
          topP,
          repetitionPenalty,
        });
        const tokId = picked.id;
        if (tokId < 0) break;
        genIds.push(tokId);
        fullText += sp.tokenizer.decode([tokId]);

        let hitMarker = null;
        for (const mk of stopMarkers) {
          if (fullText.includes(mk)) {
            hitMarker = mk;
            break;
          }
        }
        if (hitMarker) {
          const clean = includeStopMarker
            ? fullText.split(hitMarker)[0] + hitMarker
            : fullText.split(hitMarker)[0];
          const elapsed = Math.max(0.001, (performance.now() - t0) / 1000);
          self.postMessage({
            type: "specialistDone",
            reqId,
            slot,
            text: clean.trim(),
            stopped: false,
            tokens: genIds.length,
            tokPerSec: genIds.length / elapsed,
          });
          return;
        }

        if (step % 2 === 0) {
          const elapsed = Math.max(0.001, (performance.now() - t0) / 1000);
          self.postMessage({
            type: "specialistToken",
            reqId,
            slot,
            text: fullText,
            tokens: genIds.length,
            tokPerSec: genIds.length / elapsed,
          });
        }

        if (step + 1 < maxTokens && !stopRequested) {
          logits = sp.step(tokId, false).logits;
        }
      }

      const elapsed = Math.max(0.001, (performance.now() - t0) / 1000);
      self.postMessage({
        type: "specialistDone",
        reqId,
        slot,
        text: fullText.trim(),
        stopped: stopRequested,
        tokens: genIds.length,
        tokPerSec: genIds.length / elapsed,
      });
    } catch (err) {
      self.postMessage({ type: "specialistError", reqId: msg.reqId, slot: msg.slot, message: String(err?.message || err) });
    }
    return;
  }

  if (msg.type === "generate") {
    if (!model) {
      self.postMessage({ type: "error", reqId: msg.reqId, message: "No model loaded yet." });
      return;
    }
    stopRequested = false;
    try {
      const { reqId, prompt, params, excludePromptFromRep } = msg;
      const maxTokens = Math.max(1, Math.min(512, Number(params.maxTokens ?? 140)));
      const temperature = Number(params.temperature ?? 0.5);
      const topK = Number(params.topK ?? 40);
      const topP = Number(params.topP ?? 0.92);
      const repetitionPenalty = Number(params.repetitionPenalty ?? 1.15);

      model.reset();
      const promptIds = model.tokenizer.encode(prompt);
      const ids = promptIds.length ? promptIds : model.tokenizer.encode("\n");
      const maxPrompt = Math.max(1, model.cfg.block_size - 16);
      const trimmed = ids.length > maxPrompt ? ids.slice(ids.length - maxPrompt) : ids;

      let logits;
      for (let i = 0; i < trimmed.length; i++) {
        if (i > 0 && i % 8 === 0) await yieldEventLoop();
        if (stopRequested) {
          self.postMessage({ type: "done", reqId, text: "", stopped: true, tokens: 0, tokPerSec: 0 });
          return;
        }
        if (i + 1 < trimmed.length && model.prefillToken) {
          await model.prefillToken(trimmed[i]);
        } else {
          logits = (await model.stepAsync(trimmed[i], false)).logits;
        }
      }

      const contextIds = [...trimmed];
      const genIds = [];
      let fullText = "";
      const t0 = performance.now();

      for (let step = 0; step < maxTokens; step++) {
        await yieldEventLoop();
        if (stopRequested) break;
        const repCtx = excludePromptFromRep
          ? genIds
          : contextIds.slice(-model.cfg.block_size);

        const picked = sample(logits, repCtx, {
          temperature,
          topK,
          topP,
          repetitionPenalty,
        });
        const tokId = picked.id;
        if (tokId < 0) break;

        genIds.push(tokId);
        contextIds.push(tokId);
        fullText = model.tokenizer.byteLevel
          ? model.tokenizer.decode(genIds)
          : fullText + model.tokenizer.decode([tokId]);

        if (fullText.includes("\n\n\n") || fullText.includes("\nUser:") || fullText.includes("\nSystem:")) {
          const clean = fullText
            .split("\n\n\n")[0]
            .split("\nUser:")[0]
            .split("\nSystem:")[0];
          const elapsed = Math.max(0.001, (performance.now() - t0) / 1000);
          self.postMessage({
            type: "done",
            reqId,
            text: clean.trim(),
            stopped: false,
            tokens: genIds.length,
            tokPerSec: genIds.length / elapsed,
          });
          return;
        }

        const safeVisible = fullText.replace(/\n(?:U(?:s(?:e(?:r)?)?)?|S(?:y(?:s(?:t(?:e(?:m)?)?)?)?)?)$/, "");
        const elapsed = Math.max(0.001, (performance.now() - t0) / 1000);
        self.postMessage({
          type: "token",
          reqId,
          text: safeVisible.trimStart(),
          tokens: genIds.length,
          tokPerSec: genIds.length / elapsed,
        });

        if (step + 1 < maxTokens && !stopRequested) {
          logits = (await model.stepAsync(tokId, false)).logits;
        }
      }

      const elapsed = Math.max(0.001, (performance.now() - t0) / 1000);
      self.postMessage({
        type: "done",
        reqId,
        text: fullText.trim(),
        stopped: stopRequested,
        tokens: genIds.length,
        tokPerSec: genIds.length / elapsed,
      });
    } catch (err) {
      self.postMessage({ type: "error", reqId: msg.reqId, message: String(err?.message || err) });
    }
  }
};
