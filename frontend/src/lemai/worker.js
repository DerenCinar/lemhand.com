// Web Worker for LemAI browser inference — supports both local models and encrypted .lmai vaults,
// plus an internal-only Python tool-maker model (LemAI-Py) that users never chat with directly.
import { GPT, sample } from "./gpt.js";

let model = null;
let loadedKey = "";
let pyModel = null;
let pyLoadedKey = "";
let stopRequested = false;

const yieldEventLoop = () => new Promise((r) => setTimeout(r, 0));

async function loadAnyModel(cfg, onProgress) {
  if (cfg.vault && Array.isArray(cfg.shards) && cfg.shards.length > 0) {
    return GPT.loadVault(cfg.shards, cfg.keyMaterial, cfg.id, onProgress, cfg.estBytes || 0);
  }
  return GPT.load(cfg.base, onProgress);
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
          params: model.numParams(),
          step: model.meta.step,
          valLoss: model.meta.val_loss,
        });
        return;
      }
      model = null;
      loadedKey = "";
      self.postMessage({ type: "progress", id: msg.id, loaded: 0, total: msg.estBytes || 1, phase: "downloading" });
      model = await loadAnyModel(msg, (loaded, total) => {
        self.postMessage({ type: "progress", id: msg.id, loaded, total, phase: "downloading" });
      });
      loadedKey = key;
      self.postMessage({
        type: "loaded",
        id: msg.id,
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
        self.postMessage({ type: "pyStatus", reqId, text: "Loading internal Python tool-maker (5.3 MB)..." });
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
        logits = model.step(trimmed[i], false).logits;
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
        const piece = model.tokenizer.decode([tokId]);
        fullText += piece;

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
          logits = model.step(tokId, false).logits;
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
