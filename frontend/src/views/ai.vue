<script setup>
import { ref, nextTick, onMounted, onUnmounted } from 'vue'
import { RouterLink } from 'vue-router'
import { lookupOnlineFacts, tryFetchWeather, trySolveMath } from '../lemai/tools.js'
import {
  extractPythonToolCode,
  runSandboxedPython,
  shouldUsePythonTool,
} from '../lemai/py_runner.js'
import {
  INTERNAL_PY_MODEL,
  MODEL_CATALOG,
  resolveSecureLoadConfig,
} from '../lemai/vault_client.js'

const THINKING_PRESETS = {
  low: { label: 'Low', temperature: 0.35, topK: 40, topP: 0.9, repetitionPenalty: 1.15, maxTokens: 90, rag: false, ragChars: 280 },
  medium: { label: 'Medium', temperature: 0.45, topK: 40, topP: 0.92, repetitionPenalty: 1.15, maxTokens: 150, rag: true, ragChars: 420 },
  high: { label: 'High', temperature: 0.3, topK: 40, topP: 0.9, repetitionPenalty: 1.15, maxTokens: 240, rag: true, ragChars: 600 },
}

const SUGGESTIONS = [
  { icon: 'info', label: 'Who are you and who made you?', prompt: 'Who are you and who made you?' },
  { icon: 'py', label: 'Calculate compound interest on $1000 at 5% for 10 years', prompt: 'Calculate compound interest on $1000 at 5% for 10 years compounded monthly.' },
  { icon: 'py', label: 'Find the prime factors of 840', prompt: 'Find the prime factors of 840.' },
  { icon: 'weather', label: 'Check the live weather in Tokyo', prompt: 'What is the weather in Tokyo?' },
]

// UI & theme state
const theme = ref(localStorage.getItem('lemai_theme') || 'dark')
const isLanding = ref(true)
const showKnobs = ref(false)
const showModels = ref(false)

// Model & loading state
const models = MODEL_CATALOG
const activeModel = ref(models[0])
const modelReady = ref(false)
const loadVisible = ref(true)
const loadText = ref('Preparing LemAI...')
const loadPct = ref(4)
const footStatus = ref('LemAI is a custom AI by LemHand and can make mistakes.')

// Generation knobs
const thinkingLevel = ref('medium')
const knobTemp = ref(0.45)
const knobTopK = ref(40)
const knobTopP = ref(0.92)
const knobRep = ref(1.15)
const knobLen = ref(150)
const knobRag = ref(true)
const knobPyTools = ref(true)

// Chat state
const inputText = ref('')
const inputRef = ref(null)
const stageRef = ref(null)
const messages = ref([])
const generating = ref(false)
let chatHistory = []
let lastTopic = ''
let reqCounter = 0
let currentReqId = 0
let activeMsgIdx = -1
let pendingPyResolve = null

// Dedicated Vite-bundled Web Worker for model weights + internal Python tool-maker
let worker = null

function scrollToBottom() {
  nextTick(() => {
    if (stageRef.value) {
      stageRef.value.scrollTop = stageRef.value.scrollHeight
    }
  })
}

function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark'
  localStorage.setItem('lemai_theme', theme.value)
}

function setThinking(level) {
  const key = level in THINKING_PRESETS ? level : 'medium'
  thinkingLevel.value = key
  const p = THINKING_PRESETS[key]
  knobTemp.value = p.temperature
  knobTopK.value = p.topK
  knobTopP.value = p.topP
  knobRep.value = p.repetitionPenalty
  knobLen.value = p.maxTokens
  knobRag.value = p.rag
}

function closePopovers() {
  showKnobs.value = false
  showModels.value = false
}

function autoGrow() {
  const el = inputRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = Math.min(150, Math.max(34, el.scrollHeight)) + 'px'
}

async function selectModel(m) {
  closePopovers()
  if (generating.value && worker) worker.postMessage({ type: 'stop' })
  activeModel.value = m
  modelReady.value = false
  localStorage.setItem('lemai_model', m.id)
  loadVisible.value = true
  loadPct.value = 4
  loadText.value = `Loading ${m.name} (${m.sizeLabel})...`

  try {
    const loadCfg = await resolveSecureLoadConfig(m)
    worker?.postMessage({ type: 'load', ...loadCfg })
  } catch (err) {
    loadText.value = `Could not initialize vault: ${err.message || err}`
  }
}

function finishGeneration(finalText, tokens, tokPerSec, isError = false) {
  if (activeMsgIdx >= 0 && messages.value[activeMsgIdx]) {
    const msg = messages.value[activeMsgIdx]
    msg.streaming = false
    msg.text = finalText
    if (!isError && tokens > 0) {
      msg.meta = `${activeModel.value.name} • ${tokens} tok • ${tokPerSec.toFixed(1)} tok/s`
    }
  }
  if (!isError && finalText) {
    chatHistory.push({ role: 'Assistant', text: finalText })
  }
  activeMsgIdx = -1
  generating.value = false
  scrollToBottom()
}

function copyMessage(msg) {
  navigator.clipboard?.writeText(msg.text || '')
  msg.copied = true
  setTimeout(() => {
    msg.copied = false
  }, 1400)
}

function newChat() {
  if (generating.value) {
    worker?.postMessage({ type: 'stop' })
    currentReqId = ++reqCounter
    generating.value = false
  }
  chatHistory = []
  lastTopic = ''
  messages.value = []
  activeMsgIdx = -1
  isLanding.value = true
  nextTick(() => inputRef.value?.focus())
}

async function sendMessage(overrideText = null) {
  if (generating.value) {
    worker?.postMessage({ type: 'stop' })
    if (pendingPyResolve) {
      const fn = pendingPyResolve.resolve
      pendingPyResolve = null
      fn({ ok: false, stopped: true })
    }
    if (activeMsgIdx < 0) {
      currentReqId = ++reqCounter
      generating.value = false
    }
    return
  }
  if (!modelReady.value) return
  const text = (overrideText !== null ? overrideText : inputText.value).trim()
  if (!text) return

  inputText.value = ''
  nextTick(autoGrow)
  closePopovers()
  isLanding.value = false

  messages.value.push({ id: ++reqCounter, role: 'user', text })
  chatHistory.push({ role: 'User', text })
  scrollToBottom()

  // 1. Exact Calculator / Unit Converter
  const mathRes = trySolveMath(text)
  if (mathRes) {
    messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: mathRes.answer,
      directTool: mathRes,
      meta: `${activeModel.value.name} • Exact ${mathRes.tool}`,
      streaming: false,
      copied: false,
    })
    chatHistory.push({ role: 'Assistant', text: mathRes.answer })
    scrollToBottom()
    return
  }

  generating.value = true
  const myReqId = ++reqCounter
  currentReqId = myReqId

  // 2. Internal Python Tool-Maker (LemAI-Py -> Sandboxed Pyodide WebAssembly Worker)
  if (knobPyTools.value && shouldUsePythonTool(text)) {
    const idx = messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: 'Creating custom Python tool...',
      streaming: true,
      meta: `${activeModel.value.name} • Internal Python Tool`,
      pyCode: null,
      copied: false,
    }) - 1
    activeMsgIdx = idx
    scrollToBottom()

    try {
      const pyCfg = await resolveSecureLoadConfig(INTERNAL_PY_MODEL)
      const pyGen = await new Promise((resolve) => {
        pendingPyResolve = { reqId: myReqId, resolve }
        worker?.postMessage({ type: 'pyTool', reqId: myReqId, task: text, pyCfg })
      })
      if (currentReqId !== myReqId || !generating.value) {
        if (messages.value[idx]) {
          messages.value[idx].streaming = false
          messages.value[idx].text = '(stopped)'
        }
        generating.value = false
        activeMsgIdx = -1
        return
      }

      if (pyGen.ok && pyGen.code) {
        const cleanCode = extractPythonToolCode(pyGen.code)
        messages.value[idx].text = 'Running generated Python tool in sandbox...'
        const execRes = await runSandboxedPython(cleanCode, text)
        if (currentReqId !== myReqId || !generating.value) return

        if (execRes.ok) {
          messages.value[idx].pyCode = cleanCode
          messages.value[idx].meta = `${activeModel.value.name} • Created Python Tool`
          finishGeneration(execRes.result, 0, 0)
          return
        }
      }
    } catch {
      // fall through gracefully to standard LemAI generation
    }
    messages.value.splice(idx, 1)
    activeMsgIdx = -1
  }

  // 3. Live Open-Meteo Weather
  if (knobRag.value) {
    const weatherRes = await tryFetchWeather(text, lastTopic)
    if (currentReqId !== myReqId || !generating.value) return
    if (weatherRes) {
      if (weatherRes.topic) lastTopic = weatherRes.topic
      messages.value.push({
        id: ++reqCounter,
        role: 'assistant',
        text: weatherRes.answer,
        directTool: weatherRes,
        meta: `${activeModel.value.name} • Live ${weatherRes.tool}`,
        streaming: false,
        copied: false,
      })
      chatHistory.push({ role: 'Assistant', text: weatherRes.answer })
      generating.value = false
      scrollToBottom()
      return
    }
  }

  // 4. Smart Multi-Section Wikipedia + Simple Wikipedia + Wiktionary
  let ragInfo = null
  if (knobRag.value) {
    const ragChars = THINKING_PRESETS[thinkingLevel.value]?.ragChars || 420
    ragInfo = await lookupOnlineFacts(text, lastTopic, ragChars)
    if (ragInfo?.topic) lastTopic = ragInfo.topic
  }
  if (currentReqId !== myReqId || !generating.value) return

  const idx = messages.value.push({
    id: ++reqCounter,
    role: 'assistant',
    text: ragInfo ? 'Reading facts...' : 'Thinking...',
    ragInfo,
    meta: activeModel.value.name,
    streaming: true,
    copied: false,
  }) - 1
  activeMsgIdx = idx
  scrollToBottom()

  let temp = Number(knobTemp.value)
  const recent = chatHistory.slice(-8)
  let promptLines
  if (ragInfo) {
    const prior = recent.slice(0, -1).slice(-4).map((m) => `${m.role}: ${m.text}`)
    promptLines = [...prior, `System: Facts: ${ragInfo.summary}`, `User: ${text}`]
    temp = Math.min(temp, 0.3)
  } else {
    promptLines = recent.map((m) => `${m.role}: ${m.text}`)
  }
  const prompt = promptLines.join('\n') + '\nAssistant:'

  worker?.postMessage({
    type: 'generate',
    reqId: myReqId,
    prompt,
    excludePromptFromRep: Boolean(ragInfo),
    params: {
      temperature: temp,
      topK: Number(knobTopK.value),
      topP: Number(knobTopP.value),
      repetitionPenalty: Number(knobRep.value),
      maxTokens: Number(knobLen.value),
    },
  })
}

function handleKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    sendMessage()
  }
}

function onDocClick() {
  closePopovers()
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  worker = new Worker(new URL('../lemai/worker.js', import.meta.url), { type: 'module' })
  worker.onmessage = (ev) => {
    const msg = ev.data || {}
    if (msg.type === 'progress') {
      if (msg.id !== activeModel.value.id) return
      const pct = Math.min(99, Math.round((msg.loaded / Math.max(1, msg.total)) * 100))
      loadPct.value = pct
      const mbDone = (msg.loaded / 1e6).toFixed(1)
      const mbTot = (msg.total / 1e6).toFixed(1)
      loadText.value =
        pct >= 99
          ? `Decrypting & initializing ${activeModel.value.name}...`
          : `Loading ${activeModel.value.name}: ${mbDone} / ${mbTot} MB (${pct}%)`
      return
    }
    if (msg.type === 'loaded') {
      if (msg.id !== activeModel.value.id) return
      modelReady.value = true
      loadPct.value = 100
      loadVisible.value = false
      footStatus.value = `${activeModel.value.name} by LemHand • Encrypted local inference • AI can make mistakes.`
      return
    }
    if (msg.type === 'pyStatus') {
      if (msg.reqId === currentReqId && activeMsgIdx >= 0 && messages.value[activeMsgIdx]) {
        messages.value[activeMsgIdx].text = msg.text
      }
      return
    }
    if (msg.type === 'pyToolDone') {
      if (pendingPyResolve && msg.reqId === pendingPyResolve.reqId) {
        const fn = pendingPyResolve.resolve
        pendingPyResolve = null
        fn({ ok: !msg.stopped, code: msg.code || '' })
      }
      return
    }
    if (msg.type === 'pyToolError') {
      if (pendingPyResolve && msg.reqId === pendingPyResolve.reqId) {
        const fn = pendingPyResolve.resolve
        pendingPyResolve = null
        fn({ ok: false, error: msg.message || 'Python tool error' })
      }
      return
    }
    if (msg.type === 'token') {
      if (msg.reqId !== currentReqId || activeMsgIdx < 0 || !messages.value[activeMsgIdx]) return
      messages.value[activeMsgIdx].text = msg.text
      messages.value[activeMsgIdx].meta = `${activeModel.value.name} • ${msg.tokPerSec.toFixed(1)} tok/s`
      scrollToBottom()
      return
    }
    if (msg.type === 'done') {
      if (msg.reqId !== currentReqId) return
      const fallback = msg.stopped ? '(stopped)' : '(empty response)'
      finishGeneration(msg.text || fallback, msg.tokens, msg.tokPerSec)
      return
    }
    if (msg.type === 'error') {
      if (msg.reqId && msg.reqId === currentReqId) {
        finishGeneration(`Error: ${msg.message}`, 0, 0, true)
      } else {
        loadText.value = `Could not load model: ${msg.message}`
      }
    }
  }

  const savedId = localStorage.getItem('lemai_model')
  const initial = models.find((m) => m.id === savedId) || models[0]
  selectModel(initial)
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  worker?.terminate()
  worker = null
})
</script>

<template>
  <div class="lemai-root" :class="{ 'is-landing': isLanding }" :data-lemai-theme="theme">
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">
          <svg class="pixel-mascot" viewBox="0 0 16 16" shape-rendering="crispEdges">
            <rect x="7" y="1" width="2" height="1" fill="#15803d"/>
            <rect x="9" y="1" width="2" height="1" fill="#86efac"/>
            <rect x="8" y="2" width="2" height="1" fill="#4ade80"/>
            <rect x="5" y="3" width="6" height="1" fill="#4ade80"/>
            <rect x="4" y="4" width="8" height="1" fill="#4ade80"/>
            <rect x="3" y="5" width="10" height="6" fill="#22c55e"/>
            <rect x="4" y="5" width="3" height="1" fill="#86efac"/>
            <rect x="2" y="7" width="1" height="2" fill="#22c55e"/>
            <rect x="13" y="7" width="1" height="2" fill="#22c55e"/>
            <rect x="4" y="11" width="8" height="1" fill="#16a34a"/>
            <rect x="5" y="12" width="6" height="1" fill="#15803d"/>
            <g class="mascot-eyes">
              <rect x="5" y="7" width="2" height="2" fill="#052e16"/>
              <rect x="9" y="7" width="2" height="2" fill="#052e16"/>
            </g>
            <rect x="4" y="9" width="1" height="1" fill="#86efac"/>
            <rect x="11" y="9" width="1" height="1" fill="#86efac"/>
            <rect x="7" y="9" width="2" height="1" fill="#052e16"/>
            <rect x="5" y="13" width="2" height="2" fill="#16a34a"/>
            <rect x="9" y="13" width="2" height="2" fill="#16a34a"/>
          </svg>
        </div>
        <div class="brand-title">
          <strong>LemAI</strong>
          <span>by LemHand</span>
        </div>
      </div>

      <div class="top-actions">
        <RouterLink to="/" class="ghost-btn">← LemHand</RouterLink>
        <button type="button" class="ghost-btn" @click="newChat">New Chat</button>
        <button type="button" class="ghost-btn" @click="toggleTheme">
          {{ theme === 'dark' ? 'Light' : 'Dark' }}
        </button>
      </div>
    </header>

    <div v-if="loadVisible" class="load-bar" role="status" aria-live="polite">
      <span>{{ loadText }}</span>
      <div class="progress-track">
        <div class="progress-fill" :style="{ width: loadPct + '%' }"></div>
      </div>
    </div>

    <div class="app-shell">
      <main v-show="!isLanding" ref="stageRef" class="chat-stage">
        <div class="chat-column" aria-live="polite">
          <div v-for="msg in messages" :key="msg.id" class="msg-row" :class="msg.role">
            <div v-if="msg.role === 'assistant'" class="avatar" aria-hidden="true">
              <svg class="pixel-mascot" viewBox="0 0 16 16" shape-rendering="crispEdges">
                <rect x="7" y="1" width="2" height="1" fill="#15803d"/>
                <rect x="9" y="1" width="2" height="1" fill="#86efac"/>
                <rect x="8" y="2" width="2" height="1" fill="#4ade80"/>
                <rect x="5" y="3" width="6" height="1" fill="#4ade80"/>
                <rect x="4" y="4" width="8" height="1" fill="#4ade80"/>
                <rect x="3" y="5" width="10" height="6" fill="#22c55e"/>
                <rect x="4" y="5" width="3" height="1" fill="#86efac"/>
                <rect x="2" y="7" width="1" height="2" fill="#22c55e"/>
                <rect x="13" y="7" width="1" height="2" fill="#22c55e"/>
                <rect x="4" y="11" width="8" height="1" fill="#16a34a"/>
                <rect x="5" y="12" width="6" height="1" fill="#15803d"/>
                <g class="mascot-eyes">
                  <rect x="5" y="7" width="2" height="2" fill="#052e16"/>
                  <rect x="9" y="7" width="2" height="2" fill="#052e16"/>
                </g>
                <rect x="7" y="9" width="2" height="1" fill="#052e16"/>
                <rect x="5" y="13" width="2" height="2" fill="#16a34a"/>
                <rect x="9" y="13" width="2" height="2" fill="#16a34a"/>
              </svg>
            </div>

            <div class="bubble-stack">
              <div v-if="msg.directTool" class="tool-badge">
                <span class="tool-badge-tag">{{ msg.directTool.tool }}</span>
                <span>{{ msg.directTool.badge }}</span>
              </div>

              <details v-if="msg.pyCode" class="rag-details">
                <summary>Created Python Tool (LemAI-Py)</summary>
                <pre class="py-code">{{ msg.pyCode }}</pre>
              </details>

              <details v-if="msg.ragInfo" class="rag-details">
                <summary>Checked {{ msg.ragInfo.source }}</summary>
                <p>{{ msg.ragInfo.summary }}</p>
              </details>

              <div class="bubble" :class="{ streaming: msg.streaming }">{{ msg.text }}</div>

              <div v-if="msg.role === 'assistant'" class="msg-meta">
                <span>{{ msg.meta }}</span>
                <button type="button" class="copy-btn" @click="copyMessage(msg)">
                  {{ msg.copied ? 'Copied!' : 'Copy' }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>

      <!-- Side-by-side mascot + heading: NEVER stacked over or overlapping the text -->
      <section v-if="isLanding" class="landing-head">
        <svg class="pixel-mascot hero-mascot" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-label="LemAI mascot">
          <rect x="7" y="1" width="2" height="1" fill="#15803d"/>
          <rect x="9" y="1" width="2" height="1" fill="#86efac"/>
          <rect x="8" y="2" width="2" height="1" fill="#4ade80"/>
          <rect x="5" y="3" width="6" height="1" fill="#4ade80"/>
          <rect x="4" y="4" width="8" height="1" fill="#4ade80"/>
          <rect x="3" y="5" width="10" height="6" fill="#22c55e"/>
          <rect x="4" y="5" width="3" height="1" fill="#86efac"/>
          <rect x="2" y="7" width="1" height="2" fill="#22c55e"/>
          <rect x="13" y="7" width="1" height="2" fill="#22c55e"/>
          <rect x="4" y="11" width="8" height="1" fill="#16a34a"/>
          <rect x="5" y="12" width="6" height="1" fill="#15803d"/>
          <g class="mascot-eyes">
            <rect x="5" y="7" width="2" height="2" fill="#052e16"/>
            <rect x="9" y="7" width="2" height="2" fill="#052e16"/>
          </g>
          <rect x="4" y="9" width="1" height="1" fill="#86efac"/>
          <rect x="11" y="9" width="1" height="1" fill="#86efac"/>
          <rect x="7" y="9" width="2" height="1" fill="#052e16"/>
          <rect x="5" y="13" width="2" height="2" fill="#16a34a"/>
          <rect x="9" y="13" width="2" height="2" fill="#16a34a"/>
        </svg>
        <h1>What will we do today?</h1>
      </section>

      <footer class="composer-dock">
        <div class="composer-wrap" @click.stop>
          <!-- Knobs Popover -->
          <div v-if="showKnobs" class="knobs-popover">
            <div class="knobs-head">
              <strong>Generation Knobs</strong>
              <button type="button" class="copy-btn" @click="closePopovers">Done</button>
            </div>
            <div class="knob-row">
              <div class="knob-row-top"><span>Creativity (Temperature)</span><output>{{ Number(knobTemp).toFixed(2) }}</output></div>
              <input v-model.number="knobTemp" type="range" min="0" max="1.4" step="0.05">
            </div>
            <div class="knob-row">
              <div class="knob-row-top"><span>Top-k</span><output>{{ knobTopK === 0 ? 'Off' : knobTopK }}</output></div>
              <input v-model.number="knobTopK" type="range" min="0" max="100" step="1">
            </div>
            <div class="knob-row">
              <div class="knob-row-top"><span>Top-p</span><output>{{ Number(knobTopP).toFixed(2) }}</output></div>
              <input v-model.number="knobTopP" type="range" min="0.5" max="1" step="0.01">
            </div>
            <div class="knob-row">
              <div class="knob-row-top"><span>Repetition Penalty</span><output>{{ Number(knobRep).toFixed(2) }}</output></div>
              <input v-model.number="knobRep" type="range" min="1" max="1.5" step="0.01">
            </div>
            <div class="knob-row">
              <div class="knob-row-top"><span>Max Reply Length</span><output>{{ knobLen }} tok</output></div>
              <input v-model.number="knobLen" type="range" min="30" max="360" step="10">
            </div>
            <label class="knob-check">
              <input v-model="knobRag" type="checkbox">
              <span>Live Knowledge &amp; Weather Lookup</span>
            </label>
            <label class="knob-check">
              <input v-model="knobPyTools" type="checkbox">
              <span>Internal Python Tool-Maker (LemAI-Py)</span>
            </label>
          </div>

          <!-- Model & Thinking Popover -->
          <div v-if="showModels" class="model-popover">
            <button
              v-for="m in models"
              :key="m.id"
              type="button"
              class="model-opt"
              @click="selectModel(m)"
            >
              <span class="model-opt-check">{{ activeModel.id === m.id ? '✓' : '' }}</span>
              <span class="model-opt-info">
                <strong>{{ m.name }}</strong>
                <small>{{ m.subtitle }}</small>
              </span>
            </button>

            <div class="pop-divider"></div>
            <div class="pop-thinking-row">
              <span>Thinking level</span>
              <div class="think-pills" role="group" aria-label="Thinking level">
                <button type="button" class="think-pill" :class="{ active: thinkingLevel === 'low' }" @click="setThinking('low')">Low</button>
                <button type="button" class="think-pill" :class="{ active: thinkingLevel === 'medium' }" @click="setThinking('medium')">Med</button>
                <button type="button" class="think-pill" :class="{ active: thinkingLevel === 'high' }" @click="setThinking('high')">High</button>
              </div>
            </div>
          </div>

          <!-- Pill Composer -->
          <div class="composer-pill">
            <button
              type="button"
              class="plus-btn"
              :class="{ active: showKnobs }"
              title="Generation knobs & tools"
              @click="showKnobs = !showKnobs; showModels = false"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                <line x1="12" y1="5" x2="12" y2="19"></line>
                <line x1="5" y1="12" x2="19" y2="12"></line>
              </svg>
            </button>

            <textarea
              ref="inputRef"
              v-model="inputText"
              class="composer-input"
              rows="1"
              placeholder="Ask Lemmy anything..."
              @input="autoGrow"
              @keydown="handleKeydown"
            ></textarea>

            <button
              type="button"
              class="model-trigger"
              :class="{ active: showModels }"
              @click="showModels = !showModels; showKnobs = false"
            >
              <span>{{ activeModel.name }}</span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
            </button>

            <button
              type="button"
              class="send-btn"
              :class="{ 'stop-mode': generating }"
              :disabled="!modelReady && !generating"
              :title="generating ? 'Stop generating' : 'Send message'"
              @click="sendMessage()"
            >
              <svg v-if="generating" width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                <rect x="5" y="5" width="14" height="14" rx="2"/>
              </svg>
              <svg v-else width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <line x1="12" y1="19" x2="12" y2="5"></line>
                <polyline points="5 12 12 5 19 12"></polyline>
              </svg>
            </button>
          </div>

          <div v-if="!isLanding" class="composer-foot">{{ footStatus }}</div>
        </div>
      </footer>

      <div v-if="isLanding" class="landing-suggestions">
        <button
          v-for="s in SUGGESTIONS"
          :key="s.prompt"
          type="button"
          class="suggest-row"
          @click="sendMessage(s.prompt)"
        >
          <span class="suggest-dot">✦</span>
          <span>{{ s.label }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lemai-root {
  --bg: #0e100f;
  --bg-elev: #171a18;
  --bg-pill: #1b1f1d;
  --bg-pill-hover: #232926;
  --bg-popover: #1c201e;
  --border: rgba(255, 255, 255, 0.08);
  --border-strong: rgba(74, 222, 128, 0.28);
  --text: #eef4f0;
  --text-muted: #93a39a;
  --accent: #22c55e;
  --accent-bright: #4ade80;
  --accent-soft: rgba(34, 197, 94, 0.14);
  --accent-glow: rgba(34, 197, 94, 0.22);
  --user-bubble: #1d2621;
  --user-border: rgba(74, 222, 128, 0.22);
  --user-text: #eef7f1;
  --bot-bubble: #151917;
  --shadow: 0 14px 40px rgba(0, 0, 0, 0.55);

  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg);
  color: var(--text);
  font-family: "Instrument Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
}

/* Isolate completely from global Ubuntu Vanilla Framework margins/padding/min-heights */
.lemai-root *,
.lemai-root *::before,
.lemai-root *::after {
  box-sizing: border-box;
}

.lemai-root button,
.lemai-root a,
.lemai-root textarea,
.lemai-root input,
.lemai-root label,
.lemai-root h1,
.lemai-root p,
.lemai-root pre,
.lemai-root details,
.lemai-root summary {
  margin: 0;
  min-height: 0;
  min-width: 0;
  max-width: none;
  box-shadow: none;
}

.lemai-root button {
  border-radius: 0;
  line-height: 1.2;
}

.lemai-root[data-lemai-theme="light"] {
  --bg: #f6faf7;
  --bg-elev: #ffffff;
  --bg-pill: #ffffff;
  --bg-pill-hover: #edf5ef;
  --bg-popover: #ffffff;
  --border: rgba(15, 35, 24, 0.1);
  --border-strong: rgba(22, 163, 74, 0.34);
  --text: #112118;
  --text-muted: #5a7064;
  --accent: #16a34a;
  --accent-bright: #16a34a;
  --accent-soft: rgba(22, 163, 74, 0.1);
  --accent-glow: rgba(34, 197, 94, 0.18);
  --user-bubble: #e6f6ec;
  --user-border: rgba(22, 163, 74, 0.25);
  --user-text: #0f291a;
  --bot-bubble: #ffffff;
  --shadow: 0 12px 34px rgba(16, 40, 26, 0.1);
}

.lemai-root::before {
  content: "";
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  background: radial-gradient(
    ellipse 46% 36% at 50% 48%,
    var(--accent-glow) 0%,
    rgba(16, 185, 129, 0.08) 42%,
    transparent 74%
  );
  opacity: 0.32;
  transition: opacity 0.4s ease;
}

.lemai-root.is-landing::before {
  opacity: 1;
}

.topbar {
  position: relative;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 20px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.brand-mark {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--accent-soft);
  border: 1px solid var(--border-strong);
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.pixel-mascot {
  display: block;
  image-rendering: pixelated;
}

.brand-mark .pixel-mascot {
  width: 24px;
  height: 24px;
}

.hero-mascot {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  filter: drop-shadow(0 6px 18px var(--accent-glow));
  animation: mascotFloat 2.8s ease-in-out infinite;
}

.mascot-eyes {
  transform-origin: center 8px;
  animation: mascotBlink 4.6s infinite;
}

@keyframes mascotFloat {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-4px); }
}

@keyframes mascotBlink {
  0%, 92%, 100% { transform: scaleY(1); }
  95%, 97% { transform: scaleY(0.15); }
}

.brand-title {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
}

.brand-title strong {
  font-size: 15.5px;
  letter-spacing: -0.02em;
}

.brand-title span {
  font-size: 11px;
  color: var(--text-muted);
}

.top-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ghost-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-pill) 75%, transparent);
  color: var(--text-muted);
  border-radius: 999px !important;
  padding: 0 13px;
  margin: 0 !important;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  text-decoration: none;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}

.ghost-btn:hover {
  background: var(--bg-pill-hover);
  color: var(--text);
  border-color: var(--border-strong);
}

.load-bar {
  position: relative;
  z-index: 18;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 7px 18px;
  font-size: 12.5px;
  color: var(--text-muted);
}

.progress-track {
  width: 210px;
  height: 5px;
  border-radius: 999px;
  background: var(--border);
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #16a34a, #4ade80);
  border-radius: 999px;
  transition: width 0.18s ease;
}

.app-shell {
  position: relative;
  z-index: 10;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.lemai-root.is-landing .app-shell {
  justify-content: center;
  align-items: center;
  padding: 0 16px 48px;
}

.chat-stage {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 18px 16px 24px;
  scroll-behavior: smooth;
  width: 100%;
}

.chat-column {
  max-width: 740px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

/* Side-by-side mascot + heading: zero overlap! */
.landing-head {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 14px;
  margin-bottom: 24px;
  max-width: 680px;
}

.landing-head h1 {
  margin: 0;
  font-size: clamp(24px, 3.8vw, 34px);
  font-weight: 500;
  letter-spacing: -0.025em;
  line-height: 1.2;
  color: var(--text);
}

.landing-suggestions {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  width: 100%;
  max-width: 580px;
  margin: 18px auto 0;
}

.suggest-row {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  border: none !important;
  background: transparent !important;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 13.5px;
  line-height: 1.35;
  padding: 7px 12px;
  margin: 0 !important;
  border-radius: 10px !important;
  cursor: pointer;
  text-align: left;
  transition: background 0.14s, color 0.14s;
}

.suggest-row:hover {
  background: var(--accent-soft) !important;
  color: var(--text);
}

.suggest-dot {
  color: var(--accent-bright);
  font-size: 12px;
  flex-shrink: 0;
}

.msg-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.msg-row.user {
  justify-content: flex-end;
}

.avatar {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  background: var(--accent-soft);
  border: 1px solid var(--border-strong);
  display: grid;
  place-items: center;
  flex-shrink: 0;
  margin-top: 2px;
}

.avatar .pixel-mascot {
  width: 22px;
  height: 22px;
}

.bubble-stack {
  max-width: min(84%, 640px);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.msg-row.user .bubble-stack {
  align-items: flex-end;
}

.bubble {
  padding: 12px 17px;
  border-radius: 22px;
  font-size: 15px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-wrap: break-word;
}

.msg-row.user .bubble {
  background: var(--user-bubble);
  color: var(--user-text);
  border: 1px solid var(--user-border);
  border-bottom-right-radius: 7px;
}

.msg-row.assistant .bubble {
  background: var(--bot-bubble);
  color: var(--text);
  border: 1px solid var(--border);
  border-top-left-radius: 7px;
}

.bubble.streaming::after {
  content: "";
  display: inline-block;
  width: 7px;
  height: 15px;
  margin-left: 3px;
  vertical-align: -2px;
  border-radius: 2px;
  background: var(--accent-bright);
  animation: blink 0.85s steps(2, start) infinite;
}

@keyframes blink {
  to { visibility: hidden; }
}

.tool-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 12px;
  background: var(--accent-soft);
  border: 1px solid var(--border-strong);
  color: var(--accent-bright);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  font-weight: 600;
}

.tool-badge-tag {
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--accent);
  color: #052e16;
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
}

.rag-details {
  border-radius: 12px;
  border: 1px solid var(--border-strong);
  background: var(--accent-soft);
  padding: 6px 11px;
  font-size: 12.5px;
  color: var(--text-muted);
}

.rag-details summary {
  cursor: pointer;
  font-weight: 600;
  color: var(--accent-bright);
  list-style: none;
}

.rag-details p {
  margin: 6px 0 2px;
  line-height: 1.45;
  color: var(--text);
}

.py-code {
  margin: 8px 0 2px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.35);
  color: #bbf7d0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  white-space: pre-wrap;
  overflow-x: auto;
}

.msg-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11.5px;
  color: var(--text-muted);
  padding: 0 4px;
}

.copy-btn {
  border: none !important;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
  padding: 2px 7px !important;
  margin: 0 !important;
  border-radius: 6px !important;
}

.copy-btn:hover {
  background: var(--accent-soft);
  color: var(--accent-bright);
}

.composer-dock {
  width: 100%;
  padding: 8px 16px 16px;
  flex-shrink: 0;
}

.lemai-root.is-landing .composer-dock {
  padding: 0;
}

.composer-wrap {
  max-width: 680px;
  width: 100%;
  margin: 0 auto;
  position: relative;
}

.composer-pill {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px 8px 12px;
  border-radius: 28px;
  background: var(--bg-pill);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  transition: border-color 0.16s, box-shadow 0.16s;
}

.composer-pill:focus-within {
  border-color: var(--border-strong);
  box-shadow: 0 0 0 3px var(--accent-soft), var(--shadow);
}

.plus-btn {
  width: 36px;
  height: 36px;
  padding: 0 !important;
  margin: 0 !important;
  border-radius: 50% !important;
  border: none !important;
  background: transparent;
  color: var(--text-muted);
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
}

.plus-btn:hover, .plus-btn.active {
  background: var(--bg-pill-hover);
  color: var(--accent-bright);
}

.composer-input {
  flex: 1;
  min-width: 0;
  border: none !important;
  outline: none !important;
  box-shadow: none !important;
  resize: none;
  background: transparent !important;
  color: var(--text) !important;
  font-family: inherit;
  font-size: 15px;
  line-height: 1.45;
  padding: 6px 4px !important;
  margin: 0 !important;
  max-height: 150px;
  min-height: 34px !important;
  height: 34px;
}

.composer-input::placeholder {
  color: var(--text-muted);
}

.model-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 36px;
  padding: 0 12px !important;
  margin: 0 !important;
  border-radius: 999px !important;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.model-trigger:hover, .model-trigger.active {
  background: var(--bg-pill-hover);
  border-color: var(--border-strong);
}

.send-btn {
  width: 36px;
  height: 36px;
  padding: 0 !important;
  margin: 0 !important;
  border-radius: 50% !important;
  border: none !important;
  background: linear-gradient(135deg, #4ade80, #16a34a);
  color: #052e16;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
  box-shadow: 0 0 14px var(--accent-glow) !important;
}

.send-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
  box-shadow: none;
}

.send-btn.stop-mode {
  background: #ef4444;
  color: #fff;
  box-shadow: 0 0 14px rgba(239, 68, 68, 0.35);
}

.composer-foot {
  margin-top: 8px;
  text-align: center;
  font-size: 11.5px;
  color: var(--text-muted);
}

.model-popover {
  position: absolute;
  bottom: calc(100% + 10px);
  right: 42px;
  width: 280px;
  padding: 8px;
  border-radius: 18px;
  background: var(--bg-popover);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  z-index: 40;
}

.model-opt {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px !important;
  margin: 0 !important;
  border-radius: 12px !important;
  border: none !important;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.model-opt:hover {
  background: var(--bg-pill-hover);
}

.model-opt-check {
  width: 16px;
  color: var(--accent-bright);
  font-weight: 700;
  font-size: 13px;
  flex-shrink: 0;
  text-align: center;
}

.model-opt-info {
  display: flex;
  flex-direction: column;
  line-height: 1.25;
}

.model-opt-info strong {
  font-size: 13.5px;
  font-weight: 600;
}

.model-opt-info small {
  font-size: 11.5px;
  color: var(--text-muted);
}

.pop-divider {
  height: 1px;
  background: var(--border);
  margin: 6px 4px;
}

.pop-thinking-row {
  padding: 6px 8px 4px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pop-thinking-row span {
  font-size: 12.5px;
  font-weight: 600;
}

.think-pills {
  display: inline-flex;
  gap: 3px;
  background: var(--bg);
  padding: 3px;
  border-radius: 999px;
  border: 1px solid var(--border);
}

.think-pill {
  border: none !important;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  padding: 4px 9px !important;
  margin: 0 !important;
  border-radius: 999px !important;
  cursor: pointer;
}

.think-pill.active {
  background: var(--accent-soft);
  color: var(--accent-bright);
  box-shadow: inset 0 0 0 1px var(--border-strong) !important;
}

.knobs-popover {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 0;
  width: min(320px, 100%);
  padding: 15px 16px;
  border-radius: 18px;
  background: var(--bg-popover);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  z-index: 40;
}

.knobs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.knob-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
  font-size: 12.5px;
}

.knob-row-top {
  display: flex;
  justify-content: space-between;
}

.knob-row-top output {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--accent-bright);
  font-weight: 600;
}

.knob-row input[type="range"] {
  width: 100%;
  height: auto;
  padding: 0 !important;
  border: none !important;
  background: transparent !important;
  accent-color: var(--accent);
}

.knob-check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  margin-top: 6px !important;
  padding: 0 !important;
  cursor: pointer;
}

.knob-check input {
  position: static !important;
  opacity: 1 !important;
  width: 15px !important;
  height: 15px !important;
  margin: 0 !important;
  accent-color: var(--accent);
}

@media (max-width: 640px) {
  .topbar { padding: 10px 12px; }
  .landing-head { gap: 10px; }
  .hero-mascot { width: 36px; height: 36px; }
  .model-popover { right: 0; width: min(290px, 100%); }
  .bubble-stack { max-width: 90%; }
}
</style>
