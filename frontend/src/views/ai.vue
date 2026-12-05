<script setup>
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue'
import { RouterLink } from 'vue-router'
import { lookupOnlineFacts, tryFetchWeather, trySolveMath } from '../lemai/tools.js'
import {
  extractPythonToolCode,
  runSandboxedPython,
  shouldUsePythonTool,
} from '../lemai/py_runner.js'
import {
  INTERNAL_CANVAS_MODEL,
  INTERNAL_PY_MODEL,
  INTERNAL_WRITER_MODEL,
  MODEL_CATALOG,
  resolveSecureLoadConfig,
} from '../lemai/vault_client.js'
import { analyzeCanvasRequest, applyCanvasPostGuard } from '../lemai/canvas_helper.js'

const THINKING_PRESETS = {
  low: { label: 'Low', temperature: 0.35, topK: 40, topP: 0.9, repetitionPenalty: 1.15, maxTokens: 90, rag: false, ragChars: 280 },
  medium: { label: 'Medium', temperature: 0.45, topK: 40, topP: 0.92, repetitionPenalty: 1.15, maxTokens: 150, rag: true, ragChars: 420 },
  high: { label: 'High', temperature: 0.3, topK: 40, topP: 0.9, repetitionPenalty: 1.15, maxTokens: 240, rag: true, ragChars: 600 },
}

const SLASH_COMMANDS = [
  { cmd: '/canvas', mode: 'canvas', label: 'Canvas', desc: 'Build live HTML, CSS & JS webpages', badge: 'HTML/JS' },
  { cmd: '/write', mode: 'writer', label: 'Writer', desc: 'Write essays, stories, emails & follow a rubric', badge: 'Rubric' },
  { cmd: '/python', mode: 'python', label: 'Python Tool', desc: 'Generate & run a custom Python tool (LemAI-Py)', badge: 'Pyodide' },
  { cmd: '/clear', mode: 'clear', label: 'New Chat', desc: 'Clear conversation and close studio pane', badge: 'Reset' },
]

const SUGGESTIONS = [
  { label: '/canvas Create a dark green interactive Pomodoro timer webpage', prompt: '/canvas Make a 25-minute Pomodoro focus timer webpage with start, pause, and reset.' },
  { label: '/write Essay on renewable energy following a 4-point rubric', prompt: '/write The impact of renewable energy on modern cities' },
  { label: 'Calculate compound interest on $1000 at 5% for 10 years', prompt: 'Calculate compound interest on $1000 at 5% for 10 years compounded monthly.' },
  { label: 'Who are you and who made you?', prompt: 'Who are you and who made you?' },
]

// UI & theme state
const theme = ref(localStorage.getItem('lemai_theme') || 'dark')
const isLanding = ref(true)
const showPlusMenu = ref(false)
const showModels = ref(false)

// Slash command & tool mode state
const activeMode = ref(null) // null | 'canvas' | 'writer' | 'python'
const slashIdx = ref(0)

// Right-side Split Studio Pane state
const studioMode = ref(null) // null | 'canvas' | 'writer'
const canvasTab = ref('preview') // 'preview' | 'code'
const canvasHtml = ref('')
const canvasTitle = ref('LemAI Canvas')
const canvasCopied = ref(false)

const writerFormat = ref('Essay')
const writerTone = ref('Academic')
const writerLength = ref('Medium')
const writerRubric = ref('Clear thesis statement\nAt least 3 supporting arguments\nReal-world examples\nStrong conclusion')
const showRubricDrawer = ref(true)
const writerDoc = ref('')
const writerCopied = ref(false)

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
let activeSpecialistSlot = null
let worker = null

// Computed: slash command autocomplete
const slashQuery = computed(() => {
  const m = inputText.value.match(/^(\/[a-z]*)$/i)
  return m ? m[1].toLowerCase() : null
})

const filteredSlash = computed(() => {
  if (slashQuery.value === null) return []
  return SLASH_COMMANDS.filter((c) => c.cmd.startsWith(slashQuery.value))
})

const writerWordCount = computed(() => {
  const clean = writerDoc.value.trim()
  if (!clean) return 0
  return clean.split(/\s+/).filter(Boolean).length
})

const writerParaCount = computed(() => {
  const clean = writerDoc.value.trim()
  if (!clean) return 0
  return clean.split(/\n\s*\n/).filter((p) => p.trim().length > 0).length
})

// Live Rubric Checklist evaluator for LemAI Writer
const rubricChecklist = computed(() => {
  const raw = writerRubric.value.trim()
  if (!raw) return []
  const items = raw
    .split(/\r?\n|\|/)
    .map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((s) => s.length >= 3)

  const doc = writerDoc.value.trim()
  const low = doc.toLowerCase()
  const paras = doc ? doc.split(/\n\s*\n/).filter((p) => p.trim().length > 0) : []
  const words = writerWordCount.value

  return items.map((criterion) => {
    if (!doc) return { text: criterion, met: false }
    const cl = criterion.toLowerCase()
    let met = false
    if (/thesis|claim|intro/.test(cl)) {
      met = paras.length >= 2 && words >= 40
    } else if (/3\s+supporting|three\s+|arguments|body\s+paragraph|organized/.test(cl)) {
      met = paras.length >= 4 || (doc.match(/^##\s+/gm) || []).length >= 2
    } else if (/example|evidence|detail|reason/.test(cl)) {
      met = /\b(for example|such as|including|first|second|third|research|studies|evidence)\b/i.test(doc) && words >= 80
    } else if (/conclusion|ending|sign-off|summary/.test(cl)) {
      met = paras.length >= 3 && /\b(in the end|ultimately|conclusion|finally|overall|best|regards|sincerely|investing|together)\b/i.test(paras[paras.length - 1] || doc)
    } else if (/subject\s+line/.test(cl)) {
      met = /^subject:/im.test(doc)
    } else if (/greeting/.test(cl)) {
      met = /\b(dear|hi|hello)\b/i.test(doc)
    } else if (/bullet/.test(cl)) {
      met = /^-\s+/m.test(doc)
    } else {
      const kws = cl.match(/[a-z]{4,}/g) || []
      met = words >= 40 && (kws.some((k) => low.includes(k)) || paras.length >= 3)
    }
    return { text: criterion, met }
  })
})

const placeholderText = computed(() => {
  if (activeMode.value === 'canvas') return 'Describe a webpage or tweak to build in Canvas...'
  if (activeMode.value === 'writer') return 'Describe the essay, story, email, or topic to write...'
  if (activeMode.value === 'python') return 'Describe a calculation or algorithm for LemAI-Py...'
  return 'Ask Lemmy anything... (type / for tools)'
})

function scrollToBottom() {
  nextTick(() => {
    if (stageRef.value) stageRef.value.scrollTop = stageRef.value.scrollHeight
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
  showPlusMenu.value = false
  showModels.value = false
}

function activateToolMode(mode) {
  closePopovers()
  if (mode === 'clear') {
    newChat()
    return
  }
  activeMode.value = mode
  if (mode === 'canvas') {
    studioMode.value = 'canvas'
    isLanding.value = false
  } else if (mode === 'writer') {
    studioMode.value = 'writer'
    isLanding.value = false
  }
  nextTick(() => inputRef.value?.focus())
}

function selectSlashCommand(item) {
  inputText.value = ''
  slashIdx.value = 0
  activateToolMode(item.mode)
}

function clearMode() {
  activeMode.value = null
  nextTick(() => inputRef.value?.focus())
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
      msg.meta = `${msg.sourceModel || activeModel.value.name} • ${tokens} tok • ${tokPerSec.toFixed(1)} tok/s`
    }
  }
  if (!isError && finalText) {
    chatHistory.push({ role: 'Assistant', text: finalText })
  }
  activeMsgIdx = -1
  activeSpecialistSlot = null
  generating.value = false
  scrollToBottom()
}

function copyMessage(msg) {
  navigator.clipboard?.writeText(msg.text || '')
  msg.copied = true
  setTimeout(() => { msg.copied = false }, 1400)
}

function copyCanvasCode() {
  if (!canvasHtml.value) return
  navigator.clipboard?.writeText(canvasHtml.value)
  canvasCopied.value = true
  setTimeout(() => { canvasCopied.value = false }, 1400)
}

function downloadCanvasHtml() {
  if (!canvasHtml.value) return
  const blob = new Blob([canvasHtml.value], { type: 'text/html' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'lemai-canvas.html'
  a.click()
  URL.revokeObjectURL(a.href)
}

function openCanvasTab() {
  if (!canvasHtml.value) return
  const blob = new Blob([canvasHtml.value], { type: 'text/html' })
  window.open(URL.createObjectURL(blob), '_blank', 'noopener,noreferrer')
}

function copyWriterDoc() {
  if (!writerDoc.value) return
  navigator.clipboard?.writeText(writerDoc.value)
  writerCopied.value = true
  setTimeout(() => { writerCopied.value = false }, 1400)
}

function downloadWriterDoc() {
  if (!writerDoc.value) return
  const blob = new Blob([writerDoc.value], { type: 'text/markdown' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `lemai-${writerFormat.value.toLowerCase()}.md`
  a.click()
  URL.revokeObjectURL(a.href)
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
  activeMode.value = null
  studioMode.value = null
  canvasHtml.value = ''
  writerDoc.value = ''
  isLanding.value = true
  nextTick(() => inputRef.value?.focus())
}

function extractTitleFromHtml(html) {
  const m = String(html || '').match(/<title>([^<]{1,60})<\/title>/i)
  return m ? m[1].trim() : 'LemAI Canvas'
}

let activeCanvasSpec = null

async function runCanvasGeneration(promptText, myReqId) {
  const spec = analyzeCanvasRequest(promptText, canvasHtml.value)
  studioMode.value = 'canvas'

  // Instant follow-up edits (e.g. "make it purple", "change the title to ...")
  if (spec.instantEdit) {
    canvasHtml.value = spec.html
    canvasTitle.value = extractTitleFromHtml(spec.html)
    canvasTab.value = 'preview'
    const idx = messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: spec.summary,
      sourceModel: 'LemAI Canvas',
      meta: 'LemAI Canvas • Instant Edit',
      streaming: false,
      studioLink: 'canvas',
      copied: false,
    }) - 1
    activeMsgIdx = idx
    finishGeneration(spec.summary, 0, 0)
    return
  }

  activeCanvasSpec = spec
  canvasTab.value = 'code'
  canvasTitle.value = spec.title || 'LemAI Canvas'
  canvasHtml.value = '<!-- LemAI Canvas is building your webpage... -->'

  const idx = messages.value.push({
    id: ++reqCounter,
    role: 'assistant',
    text: `Preparing LemAI Canvas (${spec.type} • ${spec.color})...`,
    sourceModel: 'LemAI Canvas',
    meta: 'LemAI Canvas • HTML/CSS/JS',
    streaming: true,
    studioLink: 'canvas',
    copied: false,
  }) - 1
  activeMsgIdx = idx
  activeSpecialistSlot = 'canvas'
  scrollToBottom()

  const cfg = await resolveSecureLoadConfig(INTERNAL_CANVAS_MODEL)
  worker?.postMessage({
    type: 'specialistGenerate',
    reqId: myReqId,
    slot: 'canvas',
    label: 'LemAI Canvas',
    cfg,
    prompt: spec.prompt,
    stopMarkers: ['<!-- END CANVAS -->', '</html>'],
    includeStopMarker: false,
    params: { temperature: 0.25, topK: 25, topP: 0.9, repetitionPenalty: 1.03, maxTokens: 1350 },
  })
}

async function runWriterGeneration(promptText, myReqId) {
  studioMode.value = 'writer'
  writerDoc.value = ''

  const idx = messages.value.push({
    id: ++reqCounter,
    role: 'assistant',
    text: 'Preparing LemAI Writer...',
    sourceModel: 'LemAI Writer',
    meta: `LemAI Writer • ${writerFormat.value}`,
    streaming: true,
    studioLink: 'writer',
    copied: false,
  }) - 1
  activeMsgIdx = idx
  activeSpecialistSlot = 'writer'
  scrollToBottom()

  const rubricLine = writerRubric.value
    .split(/\r?\n/)
    .map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean)
    .join(' | ') || 'Clear structure | Engaging introduction | Supporting details | Strong conclusion'

  const cfg = await resolveSecureLoadConfig(INTERNAL_WRITER_MODEL)
  const prompt =
    `Format: ${writerFormat.value}\n` +
    `Tone: ${writerTone.value}\n` +
    `Length: ${writerLength.value}\n` +
    `Rubric: ${rubricLine}\n` +
    `Topic: ${promptText}\n---\n`

  worker?.postMessage({
    type: 'specialistGenerate',
    reqId: myReqId,
    slot: 'writer',
    label: 'LemAI Writer',
    cfg,
    prompt,
    stopMarkers: ['===END===', '\nFormat:'],
    includeStopMarker: false,
    params: {
      temperature: 0.45,
      topK: 40,
      topP: 0.92,
      repetitionPenalty: 1.08,
      maxTokens: writerLength.value === 'Long' ? 680 : (writerLength.value === 'Short' ? 320 : 520),
    },
  })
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

  let rawText = (overrideText !== null ? overrideText : inputText.value).trim()
  if (!rawText) return

  // Parse inline slash commands: "/canvas ...", "/write ...", "/python ...", "/clear"
  let modeForTurn = activeMode.value
  const slashM = rawText.match(/^\/(canvas|write|writer|python|py|clear)(?:\s+([\s\S]*))?$/i)
  if (slashM) {
    const cmd = slashM[1].toLowerCase()
    const rest = (slashM[2] || '').trim()
    if (cmd === 'clear') {
      inputText.value = ''
      newChat()
      return
    }
    if (cmd === 'canvas') {
      modeForTurn = 'canvas'
      activeMode.value = 'canvas'
      studioMode.value = 'canvas'
    } else if (cmd === 'write' || cmd === 'writer') {
      modeForTurn = 'writer'
      activeMode.value = 'writer'
      studioMode.value = 'writer'
    } else if (cmd === 'python' || cmd === 'py') {
      modeForTurn = 'python'
      activeMode.value = 'python'
    }
    if (!rest) {
      inputText.value = ''
      isLanding.value = false
      nextTick(() => inputRef.value?.focus())
      return
    }
    rawText = rest
  }

  // Main chat needs base model ready; Canvas/Writer/Python can launch immediately!
  if (!modeForTurn && !modelReady.value) return

  inputText.value = ''
  nextTick(autoGrow)
  closePopovers()
  isLanding.value = false

  const displayPrompt = modeForTurn ? `[${modeForTurn.toUpperCase()}] ${rawText}` : rawText
  messages.value.push({ id: ++reqCounter, role: 'user', text: displayPrompt })
  chatHistory.push({ role: 'User', text: rawText })
  scrollToBottom()

  const myReqId = ++reqCounter
  currentReqId = myReqId

  // Route 1: LemAI Canvas (/canvas)
  if (modeForTurn === 'canvas') {
    generating.value = true
    await runCanvasGeneration(rawText, myReqId)
    return
  }

  // Route 2: LemAI Writer (/write)
  if (modeForTurn === 'writer') {
    generating.value = true
    await runWriterGeneration(rawText, myReqId)
    return
  }

  // Route 3: Exact Calculator / Unit Converter (when not explicitly forcing /python)
  if (modeForTurn !== 'python') {
    const mathRes = trySolveMath(rawText)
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
  }

  generating.value = true

  // Route 4: Internal Python Tool-Maker (LemAI-Py -> Sandboxed Pyodide WebAssembly Worker)
  if (modeForTurn === 'python' || (knobPyTools.value && shouldUsePythonTool(rawText))) {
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
        worker?.postMessage({ type: 'pyTool', reqId: myReqId, task: rawText, pyCfg })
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
        const execRes = await runSandboxedPython(cleanCode, rawText)
        if (currentReqId !== myReqId || !generating.value) return
        if (execRes.ok) {
          messages.value[idx].pyCode = cleanCode
          messages.value[idx].meta = `${activeModel.value.name} • Created Python Tool`
          finishGeneration(execRes.result, 0, 0)
          return
        }
      }
    } catch {
      // fall through gracefully
    }
    if (modeForTurn === 'python') {
      finishGeneration('Could not generate a safe runnable Python tool for that task. Try phrasing it with specific numbers or dates!', 0, 0, true)
      return
    }
    messages.value.splice(idx, 1)
    activeMsgIdx = -1
  }

  // Route 5: Live Weather
  if (knobRag.value) {
    const weatherRes = await tryFetchWeather(rawText, lastTopic)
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

  // Route 6: Wikipedia + Simple Wikipedia + Wiktionary
  let ragInfo = null
  if (knobRag.value) {
    const ragChars = THINKING_PRESETS[thinkingLevel.value]?.ragChars || 420
    ragInfo = await lookupOnlineFacts(rawText, lastTopic, ragChars)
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
    promptLines = [...prior, `System: Facts: ${ragInfo.summary}`, `User: ${rawText}`]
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
  if (filteredSlash.value.length > 0) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      slashIdx.value = (slashIdx.value + 1) % filteredSlash.value.length
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      slashIdx.value = (slashIdx.value + filteredSlash.value.length - 1) % filteredSlash.value.length
      return
    }
    if (e.key === 'Tab' || e.key === 'Enter') {
      e.preventDefault()
      const chosen = filteredSlash.value[slashIdx.value] || filteredSlash.value[0]
      if (chosen) selectSlashCommand(chosen)
      return
    }
    if (e.key === 'Escape') {
      inputText.value = ''
      return
    }
  }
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
      footStatus.value = `${activeModel.value.name} by LemHand • Encrypted local inference • Type / for Canvas, Writer & Python tools.`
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
    // Specialist streaming: LemAI Canvas & LemAI Writer
    if (msg.type === 'specialistStatus') {
      if (msg.reqId !== currentReqId) return
      if (activeMsgIdx >= 0 && messages.value[activeMsgIdx]) {
        messages.value[activeMsgIdx].text = msg.text
      }
      return
    }
    if (msg.type === 'specialistToken') {
      if (msg.reqId !== currentReqId) return
      if (msg.slot === 'canvas') {
        const full = '<!doctype html>\n' + msg.text
        canvasHtml.value = full
        if (activeMsgIdx >= 0 && messages.value[activeMsgIdx]) {
          messages.value[activeMsgIdx].text = `Writing HTML/CSS/JS (${msg.tokens} tokens)...`
          messages.value[activeMsgIdx].meta = `LemAI Canvas • ${msg.tokPerSec.toFixed(1)} tok/s`
        }
      } else if (msg.slot === 'writer') {
        writerDoc.value = msg.text
        if (activeMsgIdx >= 0 && messages.value[activeMsgIdx]) {
          messages.value[activeMsgIdx].text = `Writing ${writerFormat.value.toLowerCase()} in Writer pane (${msg.tokens} tokens)...`
          messages.value[activeMsgIdx].meta = `LemAI Writer • ${msg.tokPerSec.toFixed(1)} tok/s`
        }
      }
      return
    }
    if (msg.type === 'specialistDone') {
      if (msg.reqId !== currentReqId) return
      if (msg.slot === 'canvas') {
        const html = applyCanvasPostGuard('<!doctype html>\n' + (msg.text || ''), activeCanvasSpec)
        activeCanvasSpec = null
        canvasHtml.value = html
        canvasTitle.value = extractTitleFromHtml(html)
        canvasTab.value = 'preview'
        const summary = msg.stopped
          ? 'Stopped Canvas generation.'
          : `Built "${canvasTitle.value}" in the Canvas preview pane! Switch between Preview and Code on the right, or ask me to tweak anything.`
        finishGeneration(summary, msg.tokens, msg.tokPerSec)
      } else if (msg.slot === 'writer') {
        writerDoc.value = (msg.text || '').trim()
        const metCount = rubricChecklist.value.filter((r) => r.met).length
        const totRub = rubricChecklist.value.length
        const rubNote = totRub > 0 ? ` (${metCount}/${totRub} rubric criteria checked)` : ''
        const summary = msg.stopped
          ? 'Stopped Writer generation.'
          : `Drafted your ${writerFormat.value.toLowerCase()} (${writerWordCount.value} words)${rubNote} in the Writer pane on the right! You can edit it directly, tweak the rubric, or download it.`
        finishGeneration(summary, msg.tokens, msg.tokPerSec)
      }
      return
    }
    if (msg.type === 'specialistError') {
      if (msg.reqId === currentReqId) {
        finishGeneration(`Specialist error: ${msg.message}`, 0, 0, true)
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
  <div class="lemai-root" :class="{ 'is-landing': isLanding, 'has-studio': Boolean(studioMode) }" :data-lemai-theme="theme">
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
        <button type="button" class="ghost-btn" :class="{ 'is-active': studioMode === 'canvas' }" @click="activateToolMode('canvas')">Canvas</button>
        <button type="button" class="ghost-btn" :class="{ 'is-active': studioMode === 'writer' }" @click="activateToolMode('writer')">Writer</button>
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

    <!-- Split Workspace: Left Chat Pane + Right Studio Pane (Canvas or Writer) -->
    <div class="workspace-grid">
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
                  <button v-if="msg.studioLink" type="button" class="copy-btn" @click="studioMode = msg.studioLink">
                    Open {{ msg.studioLink === 'canvas' ? 'Canvas' : 'Writer' }}
                  </button>
                  <button type="button" class="copy-btn" @click="copyMessage(msg)">
                    {{ msg.copied ? 'Copied!' : 'Copy' }}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </main>

        <!-- Side-by-side mascot + heading -->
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
            <!-- Slash Command Autocomplete Menu -->
            <div v-if="filteredSlash.length > 0" class="slash-popover">
              <div class="pop-section-title">LemAI Tools &amp; Commands</div>
              <button
                v-for="(item, i) in filteredSlash"
                :key="item.cmd"
                type="button"
                class="slash-opt"
                :class="{ selected: i === slashIdx }"
                @mouseenter="slashIdx = i"
                @click="selectSlashCommand(item)"
              >
                <span class="slash-cmd">{{ item.cmd }}</span>
                <span class="slash-info">
                  <strong>{{ item.label }}</strong>
                  <small>{{ item.desc }}</small>
                </span>
                <span class="slash-badge">{{ item.badge }}</span>
              </button>
            </div>

            <!-- Unified '+' Menu: Tools + Generation Knobs -->
            <div v-if="showPlusMenu" class="knobs-popover">
              <div class="knobs-head">
                <strong>Tools &amp; Knobs</strong>
                <button type="button" class="copy-btn" @click="closePopovers">Done</button>
              </div>

              <div class="tool-quick-grid">
                <button type="button" class="tool-quick-btn" :class="{ active: activeMode === 'canvas' }" @click="activateToolMode('canvas')">
                  <strong>Canvas</strong>
                  <small>HTML / CSS / JS</small>
                </button>
                <button type="button" class="tool-quick-btn" :class="{ active: activeMode === 'writer' }" @click="activateToolMode('writer')">
                  <strong>Writer</strong>
                  <small>Essays &amp; Rubric</small>
                </button>
                <button type="button" class="tool-quick-btn" :class="{ active: activeMode === 'python' }" @click="activateToolMode('python')">
                  <strong>Python</strong>
                  <small>Run Code Tool</small>
                </button>
              </div>

              <div class="pop-divider"></div>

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
                <span>Auto Internal Python Tool (LemAI-Py)</span>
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
                :class="{ active: showPlusMenu }"
                title="Tools (Canvas, Writer, Python) & Knobs"
                @click="showPlusMenu = !showPlusMenu; showModels = false"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                  <line x1="12" y1="5" x2="12" y2="19"></line>
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                </svg>
              </button>

              <!-- Active Mode Pill (Canvas / Writer / Python) -->
              <span v-if="activeMode" class="mode-pill" :class="'mode-' + activeMode">
                <span>{{ activeMode === 'canvas' ? 'Canvas' : (activeMode === 'writer' ? 'Writer' : 'Python') }}</span>
                <button type="button" class="mode-pill-x" title="Exit tool mode" @click="clearMode">×</button>
              </span>

              <textarea
                ref="inputRef"
                v-model="inputText"
                class="composer-input"
                rows="1"
                :placeholder="placeholderText"
                @input="autoGrow"
                @keydown="handleKeydown"
              ></textarea>

              <button
                type="button"
                class="model-trigger"
                :class="{ active: showModels }"
                @click="showModels = !showModels; showPlusMenu = false"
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
                :disabled="!modelReady && !activeMode && !generating"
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

      <!-- RIGHT SPLIT-SCREEN STUDIO PANE: LEMAI CANVAS -->
      <aside v-if="studioMode === 'canvas'" class="studio-pane">
        <div class="studio-head">
          <div class="studio-title-row">
            <span class="studio-badge canvas">LemAI Canvas</span>
            <strong class="studio-doc-title">{{ canvasTitle }}</strong>
          </div>
          <div class="studio-actions">
            <div class="seg-tabs">
              <button type="button" class="seg-tab" :class="{ active: canvasTab === 'preview' }" @click="canvasTab = 'preview'">Preview</button>
              <button type="button" class="seg-tab" :class="{ active: canvasTab === 'code' }" @click="canvasTab = 'code'">Code</button>
            </div>
            <button type="button" class="studio-btn" @click="copyCanvasCode">{{ canvasCopied ? 'Copied!' : 'Copy' }}</button>
            <button type="button" class="studio-btn" @click="downloadCanvasHtml">Download</button>
            <button type="button" class="studio-btn" @click="openCanvasTab">Open</button>
            <button type="button" class="studio-btn close" title="Close Canvas" @click="studioMode = null">×</button>
          </div>
        </div>

        <div class="studio-body">
          <iframe
            v-if="canvasTab === 'preview'"
            class="canvas-iframe"
            :srcdoc="canvasHtml || '<body style=&quot;margin:0;height:100vh;display:grid;place-items:center;font-family:system-ui;background:#0e100f;color:#93a39a;&quot;><p>Describe a webpage in chat to render it live here.</p></body>'"
            sandbox="allow-scripts allow-forms allow-modals"
            title="LemAI Canvas Live Preview"
          ></iframe>
          <textarea
            v-else
            v-model="canvasHtml"
            class="canvas-code-editor"
            spellcheck="false"
            placeholder="Generated HTML, CSS & JavaScript will appear here — you can edit it directly!"
          ></textarea>
        </div>
      </aside>

      <!-- RIGHT SPLIT-SCREEN STUDIO PANE: LEMAI WRITER + RUBRIC -->
      <aside v-if="studioMode === 'writer'" class="studio-pane">
        <div class="studio-head">
          <div class="studio-title-row">
            <span class="studio-badge writer">LemAI Writer</span>
            <select v-model="writerFormat" class="studio-select" title="Format">
              <option>Essay</option>
              <option>Report</option>
              <option>Story</option>
              <option>Email</option>
              <option>Summary</option>
            </select>
            <select v-model="writerTone" class="studio-select" title="Tone">
              <option>Academic</option>
              <option>Persuasive</option>
              <option>Professional</option>
              <option>Creative</option>
            </select>
            <select v-model="writerLength" class="studio-select" title="Length">
              <option>Short</option>
              <option>Medium</option>
              <option>Long</option>
            </select>
          </div>
          <div class="studio-actions">
            <button type="button" class="studio-btn" :class="{ active: showRubricDrawer }" @click="showRubricDrawer = !showRubricDrawer">
              Rubric
            </button>
            <button type="button" class="studio-btn" @click="copyWriterDoc">{{ writerCopied ? 'Copied!' : 'Copy' }}</button>
            <button type="button" class="studio-btn" @click="downloadWriterDoc">Download</button>
            <button type="button" class="studio-btn close" title="Close Writer" @click="studioMode = null">×</button>
          </div>
        </div>

        <!-- Collapsible Rubric Input + Live Checklist -->
        <div v-if="showRubricDrawer" class="rubric-drawer">
          <div class="rubric-col">
            <span class="rubric-label">Assignment Rubric (one requirement per line)</span>
            <textarea
              v-model="writerRubric"
              class="rubric-input"
              rows="3"
              placeholder="Paste rubric criteria here (e.g. Clear thesis statement, 3 supporting arguments, real-world examples, strong conclusion)..."
            ></textarea>
          </div>
          <div v-if="rubricChecklist.length" class="rubric-checks">
            <div v-for="(item, idx) in rubricChecklist" :key="idx" class="rubric-pill" :class="{ met: item.met }">
              <span>{{ item.met ? '✓' : '○' }}</span>
              <span>{{ item.text }}</span>
            </div>
          </div>
        </div>

        <div class="studio-body">
          <textarea
            v-model="writerDoc"
            class="writer-editor"
            placeholder="Your essay, story, report, or email will stream here. You can edit it freely anytime!"
          ></textarea>
        </div>

        <div class="studio-foot">
          <span>{{ writerWordCount }} words • {{ writerParaCount }} paragraphs</span>
          <span v-if="rubricChecklist.length">
            Rubric: {{ rubricChecklist.filter((r) => r.met).length }} / {{ rubricChecklist.length }} matched
          </span>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.lemai-root {
  --bg: #0e100f;
  --bg-elev: #151917;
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

/* Complete isolation from global Ubuntu Vanilla Framework CSS */
.lemai-root *,
.lemai-root *::before,
.lemai-root *::after {
  box-sizing: border-box;
}

.lemai-root button,
.lemai-root a,
.lemai-root textarea,
.lemai-root input,
.lemai-root select,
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

/* ---------- Topbar ---------- */
.topbar {
  position: relative;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 20px;
  border-bottom: 1px solid transparent;
}

.lemai-root.has-studio .topbar {
  border-bottom-color: var(--border);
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

.brand-mark .pixel-mascot { width: 24px; height: 24px; }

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

.brand-title { display: flex; flex-direction: column; line-height: 1.15; }
.brand-title strong { font-size: 15.5px; letter-spacing: -0.02em; }
.brand-title span { font-size: 11px; color: var(--text-muted); }

.top-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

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
  padding: 0 13px !important;
  margin: 0 !important;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  text-decoration: none;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}

.ghost-btn:hover, .ghost-btn.is-active {
  background: var(--accent-soft);
  color: var(--accent-bright);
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

/* ---------- Workspace Grid (Full width normally, Split 44/56 when Canvas/Writer open) ---------- */
.workspace-grid {
  position: relative;
  z-index: 10;
  flex: 1;
  min-height: 0;
  display: flex;
  width: 100%;
}

.app-shell {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.lemai-root.has-studio .app-shell {
  flex: 0 0 44%;
  max-width: 560px;
  border-right: 1px solid var(--border);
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
  gap: 18px;
}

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
  margin: 0 !important;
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
  padding: 7px 12px !important;
  margin: 0 !important;
  border-radius: 10px !important;
  cursor: pointer;
  text-align: left;
}

.suggest-row:hover {
  background: var(--accent-soft) !important;
  color: var(--text);
}

.suggest-dot { color: var(--accent-bright); font-size: 12px; flex-shrink: 0; }

/* ---------- Bubbles ---------- */
.msg-row { display: flex; align-items: flex-start; gap: 12px; }
.msg-row.user { justify-content: flex-end; }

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
.avatar .pixel-mascot { width: 22px; height: 22px; }

.bubble-stack { max-width: min(86%, 640px); display: flex; flex-direction: column; gap: 6px; }
.msg-row.user .bubble-stack { align-items: flex-end; }

.bubble {
  padding: 12px 17px;
  border-radius: 22px;
  font-size: 14.5px;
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

@keyframes blink { to { visibility: hidden; } }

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
  font-size: 12px;
  font-weight: 600;
}

.tool-badge-tag {
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--accent);
  color: #052e16;
  font-family: inherit;
  font-size: 10px;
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
.rag-details summary { cursor: pointer; font-weight: 600; color: var(--accent-bright); list-style: none; }
.rag-details p { margin: 6px 0 2px !important; line-height: 1.45; color: var(--text); }

.py-code {
  margin: 8px 0 2px !important;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.35);
  color: #bbf7d0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  white-space: pre-wrap;
  overflow-x: auto;
}

.msg-meta { display: flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--text-muted); padding: 0 4px; flex-wrap: wrap; }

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
.copy-btn:hover { background: var(--accent-soft); color: var(--accent-bright); }

/* ---------- Composer ---------- */
.composer-dock { width: 100%; padding: 8px 16px 16px; flex-shrink: 0; }
.lemai-root.is-landing .composer-dock { padding: 0; }
.composer-wrap { max-width: 680px; width: 100%; margin: 0 auto; position: relative; }

.composer-pill {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px 8px 12px;
  border-radius: 28px;
  background: var(--bg-pill);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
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
.plus-btn:hover, .plus-btn.active { background: var(--bg-pill-hover); color: var(--accent-bright); }

.mode-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  flex-shrink: 0;
  background: var(--accent-soft);
  color: var(--accent-bright);
  border: 1px solid var(--border-strong);
}

.mode-pill.mode-canvas { background: rgba(56, 189, 248, 0.16); color: #38bdf8; border-color: rgba(56, 189, 248, 0.4); }
.mode-pill.mode-writer { background: rgba(192, 132, 252, 0.16); color: #c084fc; border-color: rgba(192, 132, 252, 0.4); }

.mode-pill-x {
  border: none !important;
  background: transparent !important;
  color: inherit !important;
  font-size: 14px;
  font-weight: 700;
  padding: 0 2px !important;
  margin: 0 !important;
  cursor: pointer;
  line-height: 1;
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
.composer-input::placeholder { color: var(--text-muted); }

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
.model-trigger:hover, .model-trigger.active { background: var(--bg-pill-hover); border-color: var(--border-strong); }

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
.send-btn:disabled { opacity: 0.35; cursor: not-allowed; box-shadow: none !important; }
.send-btn.stop-mode { background: #ef4444; color: #fff; box-shadow: 0 0 14px rgba(239, 68, 68, 0.35) !important; }

.composer-foot { margin-top: 8px; text-align: center; font-size: 11.5px; color: var(--text-muted); }

/* ---------- Slash Autocomplete Popover ---------- */
.slash-popover {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 0;
  width: min(390px, 100%);
  padding: 8px;
  border-radius: 16px;
  background: var(--bg-popover);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow);
  z-index: 45;
}

.pop-section-title {
  font-size: 11px;
  font-weight: 700;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 4px 10px 6px;
}

.slash-opt {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px !important;
  margin: 0 !important;
  border: none !important;
  border-radius: 11px !important;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}
.slash-opt:hover, .slash-opt.selected { background: var(--accent-soft); }

.slash-cmd {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--accent-bright);
  min-width: 66px;
}
.slash-info { flex: 1; display: flex; flex-direction: column; line-height: 1.25; }
.slash-info strong { font-size: 13px; }
.slash-info small { font-size: 11.5px; color: var(--text-muted); }
.slash-badge {
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg);
  color: var(--text-muted);
  border: 1px solid var(--border);
}

/* ---------- Popovers ---------- */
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
.model-opt:hover { background: var(--bg-pill-hover); }
.model-opt-check { width: 16px; color: var(--accent-bright); font-weight: 700; font-size: 13px; flex-shrink: 0; text-align: center; }
.model-opt-info { display: flex; flex-direction: column; line-height: 1.25; }
.model-opt-info strong { font-size: 13.5px; font-weight: 600; }
.model-opt-info small { font-size: 11.5px; color: var(--text-muted); }

.pop-divider { height: 1px; background: var(--border); margin: 8px 4px; }
.pop-thinking-row { padding: 6px 8px 4px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pop-thinking-row span { font-size: 12.5px; font-weight: 600; }

.think-pills { display: inline-flex; gap: 3px; background: var(--bg); padding: 3px; border-radius: 999px; border: 1px solid var(--border); }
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
.think-pill.active { background: var(--accent-soft); color: var(--accent-bright); box-shadow: inset 0 0 0 1px var(--border-strong) !important; }

.knobs-popover {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 0;
  width: min(340px, 100%);
  padding: 14px 16px;
  border-radius: 18px;
  background: var(--bg-popover);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  z-index: 40;
}

.knobs-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }

.tool-quick-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}

.tool-quick-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 8px 9px !important;
  margin: 0 !important;
  border-radius: 12px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  color: var(--text);
  cursor: pointer;
  text-align: left;
}
.tool-quick-btn strong { font-size: 12.5px; }
.tool-quick-btn small { font-size: 10.5px; color: var(--text-muted); }
.tool-quick-btn:hover, .tool-quick-btn.active { border-color: var(--border-strong) !important; background: var(--accent-soft) !important; }

.knob-row { display: flex; flex-direction: column; gap: 4px; margin-bottom: 9px; font-size: 12.5px; }
.knob-row-top { display: flex; justify-content: space-between; }
.knob-row-top output { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--accent-bright); font-weight: 600; }
.knob-row input[type="range"] { width: 100%; height: auto; padding: 0 !important; border: none !important; background: transparent !important; accent-color: var(--accent); }
.knob-check { display: flex; align-items: center; gap: 8px; font-size: 12.5px; margin-top: 6px !important; padding: 0 !important; cursor: pointer; }
.knob-check input { position: static !important; opacity: 1 !important; width: 15px !important; height: 15px !important; margin: 0 !important; accent-color: var(--accent); }

/* ---------- Right Split-Screen Studio Pane (Canvas & Writer) ---------- */
.studio-pane {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-elev);
}

.studio-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}

.studio-title-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1 1 auto;
  flex-wrap: wrap;
}
.studio-doc-title {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 190px;
}

.studio-badge {
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 999px;
  letter-spacing: 0.02em;
  flex-shrink: 0;
}
.studio-badge.canvas { background: rgba(56, 189, 248, 0.16); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.35); }
.studio-badge.writer { background: rgba(192, 132, 252, 0.16); color: #c084fc; border: 1px solid rgba(192, 132, 252, 0.35); }

.studio-actions { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; flex-shrink: 0; }

.seg-tabs {
  display: inline-flex;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 2px;
}

.seg-tab {
  border: none !important;
  background: transparent !important;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  padding: 3px 9px !important;
  margin: 0 !important;
  border-radius: 999px !important;
  cursor: pointer;
}
.seg-tab.active { background: var(--accent-soft) !important; color: var(--accent-bright); }

.studio-btn {
  height: 27px;
  padding: 0 8px !important;
  margin: 0 !important;
  border-radius: 8px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.studio-btn:hover, .studio-btn.active { border-color: var(--border-strong) !important; color: var(--text); }
.studio-btn.close { width: 27px; padding: 0 !important; font-size: 15px; }

.studio-select {
  height: 28px;
  padding: 0 8px !important;
  border-radius: 8px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  color: var(--text) !important;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.studio-body { flex: 1; min-height: 0; display: flex; }

.canvas-iframe {
  width: 100%;
  height: 100%;
  border: none;
  background: #ffffff;
}

.canvas-code-editor {
  width: 100%;
  height: 100%;
  border: none !important;
  outline: none !important;
  resize: none;
  padding: 16px !important;
  background: #0b0e0d !important;
  color: #bbf7d0 !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  line-height: 1.55;
}

.rubric-drawer {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rubric-label { font-size: 11.5px; font-weight: 600; color: var(--text-muted); display: block; margin-bottom: 5px; }

.rubric-input {
  width: 100%;
  padding: 8px 10px !important;
  border-radius: 10px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg-elev) !important;
  color: var(--text) !important;
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.45;
  resize: vertical;
}

.rubric-checks { display: flex; flex-wrap: wrap; gap: 6px; }

.rubric-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text-muted);
}

.rubric-pill.met {
  border-color: var(--border-strong);
  background: var(--accent-soft);
  color: var(--accent-bright);
}

.writer-editor {
  width: 100%;
  height: 100%;
  border: none !important;
  outline: none !important;
  resize: none;
  padding: 20px 24px !important;
  background: var(--bg-elev) !important;
  color: var(--text) !important;
  font-family: "Instrument Sans", Georgia, serif;
  font-size: 15.5px;
  line-height: 1.75;
}

.studio-foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 14px;
  border-top: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-muted);
}

@media (max-width: 900px) {
  .workspace-grid { flex-direction: column; }
  .lemai-root.has-studio .app-shell { flex: 0 0 46%; max-width: none; border-right: none; border-bottom: 1px solid var(--border); }
}

@media (max-width: 640px) {
  .topbar { padding: 10px 12px; }
  .landing-head { gap: 10px; }
  .hero-mascot { width: 36px; height: 36px; }
  .model-popover { right: 0; width: min(290px, 100%); }
  .bubble-stack { max-width: 90%; }
}
</style>
